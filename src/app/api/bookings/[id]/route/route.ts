import { sameDispatchGroup } from '@/lib/qa-dispatch';
import { withBookingTelemetry, timeBooking, bookingFailure, recordBookingTiming } from "@/lib/booking-telemetry";
import { bookingTransaction, timedDatabase } from "@/lib/booking-transaction";
import { NextRequest, NextResponse } from 'next/server';
import { db as rawDb } from "@/lib/db";
const db = timedDatabase(rawDb);
import { getSession } from '@/lib/session';
import { requireRider, RiderError, riderErrorResponse } from '@/lib/rider-access';
import { riderCanTakeBooking, approvalCoversRoute, liveApprovalWhere } from '@/lib/rider-eligibility';
import { requestHasExpired } from '@/lib/job-expiry';
import { limitRequests, withRequestLog } from '@/lib/request-guard';
import { roadRoute } from '@/lib/road-routing-service';
import { routeProgress, RoutingError, type RoadRoute } from '@/lib/road-routing';
import { canRepriceRoute, latestRouteChanges } from '@/lib/route-change-store';
import { routeChangeLeg } from '@/lib/route-change-types';
import { quoteRouteChange } from '@/lib/route-change-quote';

export const runtime = 'nodejs';
async function handlePOST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await timeBooking("auth", async () => requireRider(await getSession()));
    const origin = req.headers.get('origin');
    let sameOrigin = !origin;
    try { if (origin) sameOrigin = ['http:', 'https:'].includes(new URL(origin).protocol) && new URL(origin).host === req.headers.get('host'); } catch {}
    if (req.headers.get('sec-fetch-site') === 'cross-site' || !sameOrigin) throw new RiderError('This request is not allowed.', 403);
    const { id } = await params;
    const booking = await db.booking.findUnique({ where: { id } });
    if (!booking) throw new RiderError('Booking unavailable.', 404);
    const preview = booking.status === 'PENDING' || booking.status === 'MATCHED';
    if (preview && !sameDispatchGroup(booking.customerId, session.uid)) throw new RiderError("Booking unavailable.", 404);
    if (preview && requestHasExpired(booking, new Date())) throw new RiderError('This request has expired. Refresh available jobs.', 409);
    if (booking.status === 'MATCHED' && booking.assignmentExpiresAt && booking.assignmentExpiresAt <= new Date()) throw new RiderError('This offer expired. Refresh available jobs.', 409);
    if (booking.status === 'PENDING') {
      const dispatch = await db.autoDispatch.findUnique({ where: { bookingId: id }, select: { phase: true } });
      if (dispatch && dispatch.phase !== 'OPEN') throw new RiderError('This request is being offered to a nearby rider. Choose an open request.', 403);
    }
    if (booking.riderId !== session.uid) {
      if (booking.riderId || !preview || requestHasExpired(booking, new Date()) || booking.excludedRiderIds.includes(session.uid)) throw new RiderError('This route is unavailable to you.', 403);
      const rider = await db.user.findUnique({ where: { id: session.uid }, include: { riderProfile: true, riderPresence: true } });
      if (!rider?.riderPresence?.isOnline || rider.riderProfile?.vehicleClass !== booking.vehicleClass || !await riderCanTakeBooking(db, session.uid, booking)) throw new RiderError('This route is unavailable to you.', 403);
    }
    if (!preview && !['ACCEPTED', 'PICKED_UP', 'IN_TRANSIT'].includes(booking.status)) throw new RiderError('Navigation is available only for current jobs.', 409);
    await limitRequests('rider:road-route', session.uid, 15, 60000);
    const leg = !preview ? routeChangeLeg(booking.status) : null;
    const [latest, approved] = leg ? await latestRouteChanges(db, booking, leg) : [null, null];
    if (latest?.status === 'PENDING' && latest.expiresAt.getTime() > Date.now())
      return NextResponse.json({ route: latest.currentRoute, alternative: null, approvedId: approved?.id ?? null, destination: leg, approximate: true });
    let start = { lat: booking.pickupLat, lng: booking.pickupLng };
    let finish = { lat: booking.dropoffLat, lng: booking.dropoffLng };
    let fix: { lat: number; lng: number; at: number; accuracy: number } | null = null;
    if (!preview) {
      const presence = await db.riderPresence.findUnique({ where: { userId: session.uid } });
      const age = presence?.locationAt ? Date.now() - presence.locationAt.getTime() : Infinity;
      if (presence?.lat == null || presence.lng == null || age > 30000 || age < -5000) {
        if (approved) return NextResponse.json({ route: approved.route, alternative: null, approvedId: approved.id, destination: leg, approximate: true });
        throw new RoutingError('ROUTE_LOCATION', 'Turn on location sharing and wait for a fresh location to start directions.', 422);
      }
      start = { lat: presence.lat, lng: presence.lng };
      fix = { ...start, at: presence.locationAt!.getTime(), accuracy: presence.locationAccuracy ?? 75 };
      if (booking.status === 'ACCEPTED') finish = { lat: booking.pickupLat, lng: booking.pickupLng };
    }
    const { alternative: candidate, ...route } = await timeBooking("routing.total", async () => {
      try {
        return await roadRoute(start, finish, booking.vehicleClass, undefined, recordBookingTiming, !preview);
      } catch (error) {
        if (preview || !(error instanceof RoutingError) || !['ROUTE_ALTERNATIVE_UNAVAILABLE', 'ROUTE_COOLDOWN'].includes(error.code)) throw error;
        return roadRoute(start, finish, booking.vehicleClass, undefined, recordBookingTiming);
      }
    });
    let alternative = candidate;
    if (booking.vehicleClass === 'TRICYCLE' && booking.type === 'RIDE') {
      const approval = await db.riderServiceApproval.findFirst({ where: { userId: session.uid, vehicleClass: 'TRICYCLE', service: 'RIDE', ...liveApprovalWhere() } });
      const allowed = (path: RoadRoute) => !!approval && path.coordinates.every(([lng, lat]) =>
        approvalCoversRoute(approval, { vehicleClass: 'TRICYCLE', type: 'RIDE', pickupLat: lat, pickupLng: lng, dropoffLat: lat, dropoffLng: lng }));
      if (!allowed(route))
        throw new RoutingError('ROUTE_ZONE', 'This route leaves your approved tricycle operating area. Contact support for an approved route.', 422);
      if (alternative && !allowed(alternative)) alternative = undefined;
    }
    // Check assignment/status again after the external call. A cancellation,
    // reassignment or stage change must not return obsolete navigation.
    const current = await db.booking.findUnique({ where: { id }, select: { status: true, riderId: true } });
    const sameDestination = current && (current.status === booking.status ||
      booking.status === 'PICKED_UP' && current.status === 'IN_TRANSIT');
    if (!current || !sameDestination || current.riderId !== booking.riderId || (preview && requestHasExpired(booking, new Date()))) throw new RiderError('Booking changed. Refresh the job before loading directions.', 409);
    if (!leg) return NextResponse.json({ route, alternative: null, destination: 'preview', approximate: true });
    const selected = approved ? approved.route as RoadRoute : route;
    const progress = approved && fix ? routeProgress(selected, fix) : null;
    const remaining = approved ? progress && !progress.offRoute ? progress.remainingMeters : null : route.distanceMeters;
    if (approved) {
      const samePath = (candidate: RoadRoute) => {
        const previous = selected.coordinates;
        const offset = previous.length - candidate.coordinates.length;
        return offset >= 0 && candidate.coordinates.every(([lng, lat], i) =>
          Math.abs(previous[i + offset][0] - lng) < 0.00001 && Math.abs(previous[i + offset][1] - lat) < 0.00001);
      };
      alternative = [route, alternative].find((path): path is RoadRoute => !!path && !samePath(path));
    }
    const quote = alternative ? await quoteRouteChange(booking, leg, selected, alternative, remaining, approved?.id ?? null, await canRepriceRoute(db, booking, leg)) : null;
    return NextResponse.json({ route: selected, alternative: alternative ?? null, quote, approvedId: approved?.id ?? null, destination: leg, approximate: true });
  } catch (error) {
    if (error instanceof RoutingError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    if (error && typeof error === 'object' && 'retryAfter' in error) throw error;
    return riderErrorResponse(error);
  }
}
export const POST = withBookingTelemetry("road_route", withRequestLog('rider:road-route:POST', handlePOST));
