import type { Booking } from '@prisma/client';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { LONG_HAUL_THRESHOLD_KM, VEHICLES, type VehicleMeta } from './pricing-defaults';
import { FARE_POLICY_VERSION, readFareSnapshot, RIDE_RATES, type FareSnapshot } from './fare-policy';
import { platformSettings } from './platform-settings';
import type { RoadRoute } from './road-routing';
import type { RouteChangeQuote, RouteLeg } from './route-change-types';
import { sessionSecret } from './session-secret';

type PriceTerms = Pick<VehicleMeta, 'includedKm' | 'perKm' | 'longHaulPerKm' | 'minimumFare'>;
type SignedQuote = {
  id: string; bookingId: string; riderId: string; leg: RouteLeg; priorRouteId: string | null;
  previousFareCents: number; fareCents: number; previousDistanceKm: number; distanceKm: number;
  remainingMeters: number; fareBreakdown: FareSnapshot | null; expires: number; routeHash: string; currentRouteHash: string;
};

// Use the distance difference from the same point in the trip. The saved base,
// weight, fee and surge multiplier stay tied to the original booking.
export function adjustedRouteFare(booking: Pick<Booking, 'fareBreakdown' | 'totalFare' | 'distanceKm' | 'type' | 'passengers' | 'surgeMultiplier'>, distanceChangeMeters: number, rate: PriceTerms) {
  const original = readFareSnapshot(booking.fareBreakdown, booking.totalFare);
  if (!original || original.pricingVersion !== FARE_POLICY_VERSION || !Number.isFinite(distanceChangeMeters)) return null;
  const distanceKm = Math.round(Math.max(0, booking.distanceKm + distanceChangeMeters / 1000) * 100) / 100;
  const passengers = booking.type === 'RIDE' ? booking.passengers : 1;
  const cents = (pesos: number) => Math.round(pesos * 100);
  const distanceCents = (km: number) => {
    const billable = Math.max(0, km - rate.includedKm);
    const local = Math.min(billable, Math.max(0, LONG_HAUL_THRESHOLD_KM - rate.includedKm));
    return cents((local * rate.perKm + (billable - local) * rate.longHaulPerKm) * passengers);
  };
  const oldDistance = cents(original.distanceFare);
  const newDistance = Math.max(0, oldDistance + distanceCents(distanceKm) - distanceCents(booking.distanceKm));
  const delta = newDistance - oldDistance;
  const surge = Math.max(0, cents(original.surgeFare) + Math.round(delta * (Number(booking.surgeMultiplier) - 1)));
  const subtotal = cents(original.baseFare) + newDistance + cents(original.weightFare) + surge;
  const floor = original.minimumAdjustment > 0 ? cents(original.transportFare) : Math.min(cents(original.transportFare), cents(rate.minimumFare * passengers));
  const transport = Math.max(floor, subtotal);
  const totalFare = (transport + cents(original.bookingFee)) / 100;
  return { distanceKm, fareBreakdown: {
    ...original, distanceFare: newDistance / 100, surgeFare: surge / 100,
    minimumAdjustment: (transport - subtotal) / 100, transportFare: transport / 100, totalFare,
  } };
}

const routeHash = (route: unknown) => createHash('sha256').update(JSON.stringify(route)).digest('hex');
const sign = (body: string) => createHmac('sha256', sessionSecret('SESSION_SECRET')).update('booking-route-change:' + body).digest('base64url');

export async function quoteRouteChange(booking: Booking, leg: RouteLeg, current: RoadRoute, route: RoadRoute, remainingMeters: number | null, priorRouteId: string | null, reprice: boolean): Promise<RouteChangeQuote> {
  const previousFareCents = Math.round(Number(booking.totalFare) * 100);
  let adjusted: ReturnType<typeof adjustedRouteFare> = null;
  if (reprice && remainingMeters !== null && Math.round(route.distanceMeters) !== Math.round(remainingMeters)) {
    const vehicle = booking.vehicleClass;
    const rate = booking.type === 'RIDE' ? RIDE_RATES[vehicle] : (await platformSettings()).settings.fares[vehicle];
    adjusted = adjustedRouteFare(booking, route.distanceMeters - remainingMeters, {
      ...VEHICLES[vehicle], ...rate,
    });
  }
  const fareCents = adjusted ? Math.round(adjusted.fareBreakdown.totalFare * 100) : previousFareCents;
  const quote: SignedQuote = {
    id: randomUUID(), bookingId: booking.id, riderId: booking.riderId!, leg, priorRouteId,
    previousFareCents, fareCents, previousDistanceKm: booking.distanceKm,
    distanceKm: adjusted?.distanceKm ?? booking.distanceKm, remainingMeters: Math.round(route.distanceMeters),
    fareBreakdown: adjusted?.fareBreakdown ?? null, expires: Date.now() + 120_000, routeHash: routeHash(route), currentRouteHash: routeHash(current),
  };
  const body = Buffer.from(JSON.stringify(quote)).toString('base64url');
  return { token: body + '.' + sign(body), previousFareCents, fareCents, currentRemainingMeters: remainingMeters };
}

export function readRouteChangeQuote(token: unknown, current: unknown, route: unknown, now = Date.now()): SignedQuote | null {
  if (typeof token !== 'string' || token.length > 8192 || typeof route !== 'object' || !route || typeof current !== 'object' || !current) return null;
  const [body, mac, extra] = token.split('.');
  if (!body || !mac || extra !== undefined) return null;
  const expected = Buffer.from(sign(body));
  const supplied = Buffer.from(mac);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  try {
    const quote = JSON.parse(Buffer.from(body, 'base64url').toString()) as SignedQuote;
    return quote.expires > now && quote.routeHash === routeHash(route) && quote.currentRouteHash === routeHash(current) ? quote : null;
  } catch { return null; }
}
