import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { getSession } from '@/lib/session';
import { requireRider, riderErrorResponse } from '@/lib/rider-access';
import { limitRequests, RateLimitError, withRequestLog } from '@/lib/request-guard';
import { bookingTransaction } from '@/lib/booking-transaction';
import { schedulePushDelivery } from '@/lib/push-delivery';
import { canRepriceRoute, latestRouteChanges, lockRouteBooking, requireSameRouteOrigin, RouteChangeError, routeChangeState } from '@/lib/route-change-store';
import { readRouteChangeQuote } from '@/lib/route-change-quote';
import { routeChangeLeg } from '@/lib/route-change-types';

type Params = { params: Promise<{ id: string }> };
const headers = { 'Cache-Control': 'private, no-store' };
function failure(error: unknown) {
  if (error instanceof RateLimitError) throw error;
  if (error instanceof RouteChangeError) return NextResponse.json({ error: error.message }, { status: error.status, headers });
  return riderErrorResponse(error);
}

async function get(_request: NextRequest, { params }: Params) {
  try {
    const { uid } = await requireRider(await getSession());
    const { id } = await params;
    const booking = await db.booking.findFirst({ where: { id, riderId: uid } });
    if (!booking) throw new RouteChangeError('Booking not found.', 404);
    return NextResponse.json(await routeChangeState(db, booking), { headers });
  } catch (error) { return failure(error); }
}

async function post(request: NextRequest, { params }: Params) {
  try {
    const { uid } = await requireRider(await getSession());
    requireSameRouteOrigin(request, request.nextUrl.origin);
    await limitRequests('rider:route-change', uid, 12, 60_000);
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const quote = readRouteChangeQuote(body?.quote, body?.currentRoute, body?.route);
    if (!quote || quote.bookingId !== id || quote.riderId !== uid)
      throw new RouteChangeError('Refresh the route to get a new quote.');

    const state = await bookingTransaction(db, async tx => {
      const booking = await lockRouteBooking(tx, id, { riderId: uid });
      if (!booking || booking.riderId !== uid) throw new RouteChangeError('Booking not found.', 404);
      const leg = routeChangeLeg(booking.status);
      if (!leg || leg !== quote.leg) throw new RouteChangeError('The booking stage changed. Refresh the route.');
      const now = new Date();
      const [latest, approved] = await latestRouteChanges(tx, booking, leg);
      if (latest?.id === quote.id || await tx.bookingRouteChange.findUnique({ where: { id: quote.id }, select: { id: true } }))
        return routeChangeState(tx, booking);
      if (latest?.status === 'PENDING' && latest.expiresAt > now)
        throw new RouteChangeError('The customer already has a route request to review.');
      if (now.getTime() >= quote.expires || quote.priorRouteId !== (approved?.id ?? null) ||
          quote.previousFareCents !== Math.round(Number(booking.totalFare) * 100) || quote.previousDistanceKm !== booking.distanceKm ||
          (quote.fareBreakdown && !(await canRepriceRoute(tx, booking, leg))))
        throw new RouteChangeError('The route or fare changed. Refresh to get a new quote.');

      await tx.bookingRouteChange.updateMany({
        where: { bookingId: id, status: 'PENDING' }, data: { status: 'EXPIRED', decidedAt: now },
      });
      await tx.bookingRouteChange.create({ data: {
        id: quote.id, bookingId: id, riderId: uid, leg, previousFareCents: quote.previousFareCents,
        fareCents: quote.fareCents, previousDistanceKm: quote.previousDistanceKm, distanceKm: quote.distanceKm,
        remainingMeters: quote.remainingMeters, priorRouteId: quote.priorRouteId,
        expiresAt: new Date(now.getTime() + 120_000), route: body.route as Prisma.InputJsonValue,
        currentRoute: body.currentRoute as Prisma.InputJsonValue,
        ...(quote.fareBreakdown && { fareBreakdown: quote.fareBreakdown }),
      } });
      await tx.customerNotification.create({ data: {
        sourceId: 'route-change:' + quote.id, customerId: booking.customerId, bookingId: id,
        category: booking.type, status: booking.status, title: 'Review a proposed route change',
        body: booking.refCode, url: `/?booking=${encodeURIComponent(id)}&type=${booking.type}`,
      } });
      return routeChangeState(tx, booking);
    });
    schedulePushDelivery(id);
    return NextResponse.json(state, { headers });
  } catch (error) { return failure(error); }
}

export const GET = withRequestLog('rider:route-change:GET', get);
export const POST = withRequestLog('rider:route-change:POST', post);
