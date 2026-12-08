import type { Booking, BookingRouteChange, Prisma, PrismaClient } from '@prisma/client';
import { dropoffReachedAt } from './payments';
import { routeChangeLeg, type RouteChange, type RouteChangeState, type RouteLeg } from './route-change-types';

type Database = PrismaClient | Prisma.TransactionClient;

export class RouteChangeError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}

export async function canRepriceRoute(db: Database, booking: Booking, leg: RouteLeg) {
  return leg === 'dropoff' && booking.paymentMethod === 'CASH' && booking.paymentStatus === 'UNPAID' &&
    !booking.paidAt && !booking.customerPaidAt && !booking.riderReceivedAt && !booking.customerDropoffConfirmedAt &&
    !booking.rewardVoucherId && !booking.rewardStamps && Number(booking.rewardDiscount) === 0 &&
    (booking.type !== 'DELIVERY' || !(await dropoffReachedAt(db, booking.id)));
}

export function latestRouteChanges(db: Database, booking: Booking, leg: RouteLeg) {
  const where = { bookingId: booking.id, riderId: booking.riderId ?? '', leg };
  return Promise.all([
    db.bookingRouteChange.findFirst({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
    db.bookingRouteChange.findFirst({ where: { ...where, status: 'APPROVED' }, orderBy: { decidedAt: 'desc' } }),
  ]);
}

function routeChangeView(row: BookingRouteChange, now: Date): RouteChange {
  return {
    id: row.id, leg: row.leg as RouteLeg, expiresAt: row.expiresAt.toISOString(),
    status: row.status === 'PENDING' && row.expiresAt <= now ? 'EXPIRED' : row.status as RouteChange['status'],
    previousFareCents: row.previousFareCents, fareCents: row.fareCents, remainingMeters: row.remainingMeters,
    ...(row.status === 'PENDING' && row.expiresAt > now && { currentRoute: row.currentRoute as RouteChange['route'] }),
    route: row.route as RouteChange['route'],
  };
}

export async function routeChangeState(db: Database, booking: Booking): Promise<RouteChangeState> {
  const leg = routeChangeLeg(booking.status);
  if (!leg) return { latest: null, approved: null };
  const [latest, approved] = await latestRouteChanges(db, booking, leg);
  const now = new Date();
  return { latest: latest && routeChangeView(latest, now), approved: approved && routeChangeView(approved, now) };
}

export function requireSameRouteOrigin(request: Request, origin: string) {
  const supplied = request.headers.get('origin');
  if ((supplied && supplied !== origin) || request.headers.get('sec-fetch-site') === 'cross-site')
    throw new RouteChangeError('This request is not allowed.', 403);
}

export async function lockRouteBooking(tx: Prisma.TransactionClient, id: string, participant: { customerId: string } | { riderId: string }) {
  const rows = 'customerId' in participant
    ? await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Booking" WHERE "id" = ${id} AND "customerId" = ${participant.customerId} FOR UPDATE`
    : await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Booking" WHERE "id" = ${id} AND "riderId" = ${participant.riderId} FOR UPDATE`;
  return rows.length ? tx.booking.findUnique({ where: { id, ...participant } }) : null;
}
