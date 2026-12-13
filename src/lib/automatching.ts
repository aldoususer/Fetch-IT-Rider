import { riderGroup } from './qa-dispatch';
import { planningTravelSeconds } from "./eta-policy";
import { distanceMeters } from './road-routing';
import { randomUUID } from 'node:crypto';
import type { Booking, Prisma, PrismaClient } from '@prisma/client';
import { activeRiderStatuses, freshPresenceWhere, shortlistRiders, rankRiders, usableMatchingLocation, type RankedRider } from './matching-policy';
import { bookingCoverageAreas } from "./rider-coverage";
import { liveApprovalWhere, approvalCoversRoute } from './rider-eligibility';
import { defaultPlatformSettings, validatePlatformSettings } from './platform-policy';
import { requestHasExpired } from './job-expiry';
import { cancellationDay as philippineDay } from './rider-cancellation-policy';
import { roadRoute, routingEnabled } from './road-routing-service';
import { readRiderFeeOfferPauses } from "./rider-fee-offer-pause";
import { reserveAvailableRider } from './dispatch';
import { recordBookingEvent } from './booking-events';
import { queueRiderPushTask } from './rider-push-tasks';

const actor = { name: 'Automatic matching', role: 'ADMIN' as const };
const settingsFor = async (db: Pick<PrismaClient, 'platformConfig'>) => {
  const row = await db.platformConfig.findUnique({ where: { id: 'platform' } });
  return row ? validatePlatformSettings(row.settings) : defaultPlatformSettings();
};
export async function queueAutomaticMatching(tx: Prisma.TransactionClient, booking: Booking) {
  const settings = await settingsFor(tx);
  // Future pickups remain visible as scheduled requests. They become matchable
  // when due through the recovery endpoint/feed, not a long-lived browser timer.
  await tx.autoDispatch.create({ data: { bookingId: booking.id, phase: settings.automatchingEnabled ? 'SEARCHING' : 'OPEN', nextAt: booking.scheduledAt && booking.scheduledAt > new Date() ? booking.scheduledAt : new Date() } });
}
async function openRequest(tx: Prisma.TransactionClient, booking: Booking, reason: string, noEligibleRider = false) {
  // Keep per-booking exclusions after matching ends. A missed or declined
  // offer must not return to that rider through the open list or push fanout.
  await tx.autoDispatch.update({ where: { bookingId: booking.id }, data: { phase: 'OPEN', lastReason: reason, pickupEtaSeconds: null, ranking: noEligibleRider ? 'no_eligible_rider' : null } });
  await queueRiderPushTask(tx, booking.id, 'NEW_REQUEST', `open:${booking.id}:${booking.updatedAt.getTime()}`);
}
// Each offer starts close to pickup. A stricter platform cap still applies.
export function pickupRadiiKm(vehicle: Booking['vehicleClass'], capKm: number) {
  const stages = vehicle === 'TRICYCLE' ? [0.5, 0.75, 1]
    : vehicle === 'MOTORCYCLE' ? [0.5, 1, 1.5]
    : vehicle === 'SEDAN' ? [1, 1.5, 2] : [capKm];
  return [...new Set(stages.map(radius => Math.min(radius, capKm)))];
}

async function* chooseRiders(db: PrismaClient, booking: Booking, capKm: number) {
  const stages = pickupRadiiKm(booking.vehicleClass, capKm);
  const radiusKm = stages[stages.length - 1];
  const now = new Date();
  const { start, end } = philippineDay(now);
  const completedHistory: Prisma.BookingWhereInput = {
    status: 'DELIVERED', deliveredAt: { gte: start, lt: end },
  };
  const latitudeRange = radiusKm / 110, longitudeRange = latitudeRange / Math.max(.01, Math.cos(booking.pickupLat * Math.PI / 180));
  const riders = await db.user.findMany({ where: { role: 'RIDER', isBanned: false, AND: [riderGroup(booking.customerId)], id: { notIn: booking.excludedRiderIds }, riderCoverageAreas: { hasSome: bookingCoverageAreas(booking) },
    riderProfile: { vehicleClass: booking.vehicleClass }, riderPresence: { ...freshPresenceWhere(now), lat: { gte: booking.pickupLat - latitudeRange, lte: booking.pickupLat + latitudeRange }, lng: { gte: booking.pickupLng - longitudeRange, lte: booking.pickupLng + longitudeRange } },
    bookingsAsRider: { none: { status: { in: [...activeRiderStatuses] } } },
    riderApprovals: { some: { vehicleClass: booking.vehicleClass, service: booking.type, ...liveApprovalWhere(now) } },
    pushSubscriptions: { some: {} },
  }, select: {
    id: true,
    authInvalidBefore: true,
    pushSubscriptions: { select: { updatedAt: true } },
    riderPresence: true,
    riderApprovals: { where: { vehicleClass: booking.vehicleClass, service: booking.type, ...liveApprovalWhere(now) } },
    _count: { select: { bookingsAsRider: { where: completedHistory } } },
  } });
  const eligible = riders.filter(rider => (!rider.authInvalidBefore || rider.pushSubscriptions.some(subscription => subscription.updatedAt > rider.authInvalidBefore!)) && rider.riderApprovals.some(approval => approvalCoversRoute(approval, booking)));
  const pickup = { lat: booking.pickupLat, lng: booking.pickupLng };
  const feePauses = await readRiderFeeOfferPauses(db, eligible.map(rider => rider.id), now);
  const available = eligible.filter(rider => !feePauses.has(rider.id));
  const ratings = available.length < 2 ? [] : await db.customerReview.groupBy({
    by: ['riderId'],
    where: { riderId: { in: available.map(rider => rider.id) }, booking: { type: booking.type, status: 'DELIVERED' } },
    _avg: { rating: true },
  });
  const ratingsByRider = new Map(ratings.map(row => [row.riderId, row._avg.rating]));
  const pool = available.map(rider => ({
    id: rider.id,
    riderPresence: rider.riderPresence,
    completedBookings: rider._count.bookingsAsRider,
    serviceRating: ratingsByRider.get(rider.id) ?? null,
  }));
  // Read the pool once. Only route the next band if the closer one cannot
  // supply a rider. Empty searches never increment the offer count.
  let previousKm = 0;
  for (const stageKm of stages) {
    const band = pool.filter(({ riderPresence: fix }) => usableMatchingLocation(fix, now.getTime()) &&
      (previousKm === 0 || distanceMeters({ lat: fix!.lat!, lng: fix!.lng! }, pickup) > previousKm * 1000));
    previousKm = stageKm;
    const candidates = shortlistRiders(band, pickup, stageKm, now.getTime());
    const last = stageKm === radiusKm;
    if (!candidates.length && !last) continue;
    const ranked = await rankBand(candidates);
    if (ranked.length || last) yield { candidates: ranked, stageKm, last };
  }

  async function rankBand(candidates: RankedRider[]) {
    if (routingEnabled()) {
      // Up to three bounded calls per searched band, outside database locks. The routing service
      // shares the existing ORS quota and cache; no extra paid API is introduced.
      const deadlineAt = Date.now() + 3000;
      const routesByPosition = new Map<string, ReturnType<typeof roadRoute>>();
      const results = await Promise.all(candidates.map(async candidate => {
        try {
          // Riders at the same position must receive the same routing result.
          // Parallel requests for the same route can otherwise race for its cache lease.
          const position = `${candidate.lat}:${candidate.lng}`;
          let routeRequest = routesByPosition.get(position);
          if (!routeRequest) {
            routeRequest = roadRoute(candidate, pickup, booking.vehicleClass, { deadlineAt });
            routesByPosition.set(position, routeRequest);
          }
          const route = await routeRequest;
          if (booking.vehicleClass === 'TRICYCLE' && booking.type === 'RIDE') {
            const approvals = eligible.find(rider => rider.id === candidate.id)!.riderApprovals;
            if (route.coordinates.some(([lng, lat]) => !approvals.some(approval => approvalCoversRoute(approval, { ...booking, pickupLat: lat, pickupLng: lng, dropoffLat: lat, dropoffLng: lng })))) return null;
          }
          return { ...candidate, pickupEtaSeconds: planningTravelSeconds(route.distanceMeters, route.durationSeconds, booking.vehicleClass) };
        } catch (failure) {
          // No reachable road / out-of-area is not a candidate. Provider outages
          // or shared quota exhaustion fall back honestly to nearby distance.
          return ['ROUTE_SNAP', 'SERVICE_UNAVAILABLE'].includes((failure as { code?: string }).code ?? '') || (failure as { status?: number }).status === 422 ? null : candidate;
        }
      }));
      return rankRiders(results.filter((rider): rider is RankedRider => rider !== null));
    }
    return rankRiders(candidates);
  }
}
// One step is fenced by a persisted worker token. Booking/user row locks are
// shared with manual dispatch and acceptance, preventing duplicate assignment.
export async function advanceAutomaticMatching(db: PrismaClient, bookingId: string, token: string) {
  const settings = await settingsFor(db), now = new Date();
  const prepared = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" = ${bookingId} FOR UPDATE`;
    let booking = await tx.booking.findUnique({ where: { id: bookingId } });
    const dispatch = await tx.autoDispatch.findUnique({ where: { bookingId } });
    if (!booking || !dispatch || !['SEARCHING', 'OFFERED'].includes(dispatch.phase) || dispatch.workerToken !== token || !dispatch.workerUntil || dispatch.workerUntil <= now) return null;
    if (!['PENDING', 'MATCHED'].includes(booking.status) || requestHasExpired(booking, now)) {
      await tx.autoDispatch.update({ where: { bookingId }, data: { phase: 'DONE' } }); return null;
    }
    if (booking.scheduledAt && booking.scheduledAt > now || booking.paymentMethod !== 'CASH' && booking.paymentStatus !== 'PAID') return null;
    if (booking.status === 'MATCHED') {
      if (dispatch.phase !== 'OFFERED') return null; // A staff member owns this offer.
      if (booking.assignmentExpiresAt && booking.assignmentExpiresAt > now) return { wait: true };
      const previous = booking.riderId;
      booking = await tx.booking.update({ where: { id: bookingId }, data: { status: 'PENDING', riderId: null, assignmentExpiresAt: null,
        excludedRiderIds: [...new Set([...booking.excludedRiderIds, ...(previous ? [previous] : [])])] } });
      await recordBookingEvent(tx, bookingId, actor, { action: 'REASSIGNED', fromStatus: 'MATCHED', toStatus: 'PENDING', reason: 'Offer expired; checking another nearby rider.' });
      await tx.autoDispatch.update({ where: { bookingId }, data: { phase: 'SEARCHING', nextAt: now } });
    }
    if (!settings.automatchingEnabled || dispatch.attempts >= settings.matchingMaxOffers) { await openRequest(tx, booking, 'Released to open requests after automatic offers.'); return null; }
    return { booking };
  });
  if (!prepared || 'wait' in prepared) return;
  for await (const { candidates, stageKm, last } of chooseRiders(db, prepared.booking, settings.matchingRadiusKm)) {
    const expand = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" = ${bookingId} FOR UPDATE`;
      const booking = await tx.booking.findUnique({ where: { id: bookingId } }), dispatch = await tx.autoDispatch.findUnique({ where: { bookingId } }), now = new Date();
      if (!booking || booking.status !== 'PENDING' || booking.riderId || !dispatch || dispatch.workerToken !== token || !dispatch.workerUntil || dispatch.workerUntil <= now || dispatch.phase !== 'SEARCHING' || requestHasExpired(booking, now)) return;
      for (const candidate of candidates) {
        try { await reserveAvailableRider(tx, candidate.id, booking, now, true); } catch (error) { if ((error as { status?: number }).status) continue; throw error; }
        const presence = await tx.riderPresence.findUnique({ where: { userId: candidate.id } });
        // A rider may move while ORS was loading. Re-rank on a later recovery
        // instead of offering a job using an obsolete candidate snapshot.
        if (!usableMatchingLocation(presence, now.getTime()) || distanceMeters({ lat: presence!.lat!, lng: presence!.lng! }, candidate) > 100 || distanceMeters({ lat: presence!.lat!, lng: presence!.lng! }, {lat:booking.pickupLat,lng:booking.pickupLng}) > stageKm * 1000 || !await tx.customerPushSubscription.findFirst({ where: { customerId: candidate.id }, select: { id: true } })) continue;
        const until = new Date(now.getTime() + settings.matchingOfferSeconds * 1000);
        await tx.booking.update({ where: { id: bookingId }, data: { status: 'MATCHED', riderId: candidate.id, matchedAt: now, assignmentExpiresAt: until } });
        await tx.riderPresence.update({ where: { userId: candidate.id }, data: { lastOfferAt: now } });
        const ranking = candidates.every(rider => rider.pickupEtaSeconds !== null) ? 'ROAD_ETA' : 'DISTANCE';
        const pickupMetric = ranking === 'ROAD_ETA' ? 'pickup road ETA' : 'pickup distance';
        await tx.autoDispatch.update({ where: { bookingId }, data: {
          phase: 'OFFERED', attempts: { increment: 1 }, nextAt: until,
          pickupEtaSeconds: ranking === 'ROAD_ETA' ? candidate.pickupEtaSeconds : null, ranking,
          lastReason: `Prioritized fewer completed jobs today (PH time), location freshness and ${pickupMetric}. Ties at the same location or with similar pickup estimates considered the rating for this service, then time since the last offer.`,
        } });
        await recordBookingEvent(tx, bookingId, actor, { action: dispatch.attempts ? 'REASSIGNED' : 'ASSIGNED', fromStatus: 'PENDING', toStatus: 'MATCHED', riderId: candidate.id, reason: 'Exclusive nearby-rider offer. Rider acceptance is still required.' });
        return;
      }
      if (!last) return true;
      await openRequest(tx, booking, 'No eligible rider available. The request remains open.', true);
    }, { maxWait: 5000, timeout: 15000 });
    if (!expand) return;
  }
}

export async function runAutomaticMatching(db: PrismaClient, bookingId: string, deliver: () => Promise<unknown>, budgetMs = 240_000) {
  const token = randomUUID(), now = new Date();
  const claimed = await db.autoDispatch.updateMany({ where: { bookingId, phase: { in: ['SEARCHING', 'OFFERED'] }, nextAt: { lte: now }, OR: [{ workerUntil: null }, { workerUntil: { lte: now } }] },
    data: { workerToken: token, workerUntil: new Date(now.getTime() + budgetMs + 15_000) } });
  if (!claimed.count) return;
  try {
    const deadline = Date.now() + budgetMs;
    while (Date.now() < deadline) {
      const current = await db.autoDispatch.findUnique({ where: { bookingId }, include: { booking: { select: { status: true } } } });
      if (!current || current.workerToken !== token || !['SEARCHING', 'OFFERED'].includes(current.phase) || !['PENDING', 'MATCHED'].includes(current.booking.status)) break;
      if (current.nextAt <= new Date()) { await advanceAutomaticMatching(db, bookingId, token); await deliver(); }
      await new Promise(resolve => setTimeout(resolve, Math.min(5000, Math.max(1000, current.nextAt.getTime() - Date.now()))));
    }
  } finally {
    await db.autoDispatch.updateMany({ where: { bookingId, workerToken: token }, data: { workerToken: null, workerUntil: null } });
  }
}
export async function matchingRecoveryIds(db: PrismaClient, limit = 2) {
  const now = new Date();
  return db.autoDispatch.findMany({ where: { phase: { in: ['SEARCHING', 'OFFERED'] }, nextAt: { lte: now }, OR: [{ workerUntil: null }, { workerUntil: { lte: now } }], booking: { status: { in: ['PENDING', 'MATCHED'] }, OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] } }, orderBy: { nextAt: 'asc' }, take: limit, select: { bookingId: true } });
}
