import type { Prisma } from '@prisma/client';
import { distanceMeters, validRoutePoint, type RoutePoint } from './road-routing';

export const MATCH_LOCATION_MAX_MS = 120_000;
export const ACCEPT_LOCATION_MAX_MS = 30_000;
export const MATCH_ACCURACY_METERS = 100;
export const activeRiderStatuses = ['MATCHED', 'ACCEPTED', 'PICKED_UP', 'IN_TRANSIT'] as const;
export const dispatchSelect = { phase: true, attempts: true, pickupEtaSeconds: true, ranking: true } as const;
// Older bookings have no dispatch row and retain their existing open-list flow.
export const openDispatchWhere: Prisma.BookingWhereInput = { OR: [{ dispatch: null }, { dispatch: { phase: 'OPEN' } }] };
export type MatchingFix = { lat: number | null; lng: number | null; locationAt: Date | null; locationAccuracy: number | null };
export function usableMatchingLocation(fix: MatchingFix | null | undefined, now = Date.now(), maximumAge = MATCH_LOCATION_MAX_MS) {
  return !!fix && validRoutePoint(fix) && !!fix.locationAt && now - fix.locationAt.getTime() <= maximumAge &&
    fix.locationAt.getTime() <= now + 5000 && fix.locationAccuracy !== null && Number.isFinite(fix.locationAccuracy) && fix.locationAccuracy >= 0 && fix.locationAccuracy <= MATCH_ACCURACY_METERS;
}
export function freshPresenceWhere(now = new Date()): Prisma.RiderPresenceWhereInput {
  return { isOnline: true, OR: [{ offerPausedUntil: null }, { offerPausedUntil: { lte: now } }], lat: { not: null }, lng: { not: null }, locationAt: { gte: new Date(now.getTime() - MATCH_LOCATION_MAX_MS), lte: new Date(now.getTime() + 5000) }, locationAccuracy: { gte: 0, lte: MATCH_ACCURACY_METERS } };
}
export function onlineLocationInput(value: unknown, now = Date.now()) {
  if (value && typeof value === 'object' && 'simulatedFor' in value) throw new Error('Refresh Rider and share your device location.');
  const fix = value as { lat: number; lng: number; accuracy: number; capturedAt: number } | null;
  if (!fix || !validRoutePoint(fix) || !Number.isFinite(fix.capturedAt) || now - fix.capturedAt > ACCEPT_LOCATION_MAX_MS || fix.capturedAt > now + 5000 ||
      !Number.isFinite(fix.accuracy) || fix.accuracy < 0 || fix.accuracy > MATCH_ACCURACY_METERS) throw new Error('Share a fresh, accurate location to continue. Turn on device location and try again outdoors.');
  return { lat: fix.lat, lng: fix.lng, locationAt: new Date(fix.capturedAt), locationAccuracy: fix.accuracy };
}
export type RankedRider = {
  id: string;
  lat: number;
  lng: number;
  locationAt: Date;
  waitingSince: Date;
  distanceMeters: number;
  pickupEtaSeconds: number | null;
  completedBookings: number;
  serviceRating: number | null;
};

type NearbyRider = {
  id: string;
  completedBookings: number;
  serviceRating: number | null;
  riderPresence: (MatchingFix & { onlineAt: Date | null; lastOfferAt: Date | null }) | null;
};

function compareWaitingTime(a: RankedRider, b: RankedRider) {
  return a.waitingSince.getTime() - b.waitingSince.getTime() || a.id.localeCompare(b.id);
}

function pickupBands(riders: RankedRider[], now: number, byRoad: boolean) {
  const metric = (rider: RankedRider) => byRoad ? rider.pickupEtaSeconds! : rider.distanceMeters;
  const tier = (rider: RankedRider) => Number(now - rider.locationAt.getTime() > 60_000);
  const minimum = [0, 1].map(value => Math.min(...riders.filter(rider => tier(rider) === value).map(metric)));
  const bucket = (rider: RankedRider) => Math.floor((metric(rider) - minimum[tier(rider)]) / (byRoad ? 30 : 100));
  return { tier, bucket, key: (rider: RankedRider) => `${rider.completedBookings}:${tier(rider)}:${bucket(rider)}` };
}

const samePosition = (rider: RankedRider) => `${rider.completedBookings}:${rider.lat}:${rider.lng}`;

function reorderTies(ranked: RankedRider[], keyFor: (rider: RankedRider) => string | null, compare: (a: RankedRider, b: RankedRider) => number) {
  const slots = new Map<string, number[]>();
  ranked.forEach((rider, index) => {
    const key = keyFor(rider);
    if (key === null) return;
    const positions = slots.get(key);
    if (positions) positions.push(index);
    else slots.set(key, [index]);
  });
  for (const positions of slots.values()) {
    if (positions.length < 2) continue;
    const ordered = positions.map(index => ranked[index]).sort(compare);
    positions.forEach((index, offset) => { ranked[index] = ordered[offset]; });
  }
}

function preferServiceRatings(ranked: RankedRider[], keyFor: (rider: RankedRider) => string) {
  // Unrated riders retain their slots. A missing review is not a low score.
  reorderTies(ranked, rider => rider.serviceRating == null ? null : keyFor(rider),
    (a, b) => b.serviceRating! - a.serviceRating!);
}

export function shortlistRiders(riders: NearbyRider[], pickup: RoutePoint, radiusKm: number, now = Date.now()): RankedRider[] {
  const ranked = riders.flatMap(rider => {
    const fix = rider.riderPresence;
    if (!usableMatchingLocation(fix, now)) return [];
    const point = { lat: fix!.lat!, lng: fix!.lng! }, distance = distanceMeters(point, pickup);
    return distance <= radiusKm * 1000 ? [{
      id: rider.id, ...point, locationAt: fix!.locationAt!,
      waitingSince: fix!.lastOfferAt ?? fix!.onlineAt ?? new Date(0),
      distanceMeters: distance, pickupEtaSeconds: null, completedBookings: rider.completedBookings, serviceRating: rider.serviceRating,
    }] : [];
  }).sort((a, b) =>
    a.completedBookings - b.completedBookings ||
    a.distanceMeters - b.distanceMeters ||
    compareWaitingTime(a, b)
  );
  preferServiceRatings(ranked, pickupBands(ranked, now, false).key);
  preferServiceRatings(ranked, samePosition);
  return ranked.slice(0, 3);
}
export function rankRiders(riders: RankedRider[], now = Date.now()) {
  // Compare road ETA only when every remaining candidate has a route. Never
  // compare metres with seconds or pretend an estimate uses live traffic.
  const byRoad = riders.length > 0 && riders.every(rider => rider.pickupEtaSeconds !== null);
  const { tier, bucket, key } = pickupBands(riders, now, byRoad);
  const ranked = [...riders].sort((a, b) =>
    a.completedBookings - b.completedBookings ||
    tier(a) - tier(b) ||
    bucket(a) - bucket(b) ||
    compareWaitingTime(a, b)
  );

  reorderTies(ranked, samePosition, compareWaitingTime);
  preferServiceRatings(ranked, key);
  preferServiceRatings(ranked, samePosition);
  return ranked;
}

export function availableRequestWhere(riderId: string, now = new Date()): Prisma.BookingWhereInput {
  return { OR: [
    { status: 'PENDING', riderId: null, NOT: { excludedRiderIds: { has: riderId } }, AND: [{ OR: [openDispatchWhere, { scheduledAt: { gt: now } }] }] },
    { status: 'MATCHED', riderId, OR: [{ assignmentExpiresAt: null }, { assignmentExpiresAt: { gt: now } }] },
  ] };
}
