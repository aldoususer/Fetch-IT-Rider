import { availableRequestWhere, usableMatchingLocation } from '@/lib/matching-policy';
import { staleRequestWhere } from "@/lib/job-expiry";
import { riderCoverageMatches } from "@/lib/rider-coverage";
import { liveApprovalWhere, approvalCoversRoute } from "@/lib/rider-eligibility";
import { dispatchPaymentWhere } from "@/lib/dispatch";
// GET /api/rider/stats
// Aggregated stats for the rider dashboard header.

import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getRiderSession } from "@/lib/rider-access";
import { cancellationDay, offersPaused, pauseMessage } from '@/lib/rider-cancellation-policy';
import { riderCancellationSummary } from '@/lib/rider-cancellation';
import { readCashEarningsByDay } from '@/lib/rider-cash-fees';
import { ONLINE_SHARE_PAID, REWARD_SHARE_PAID } from "@/lib/payout-shares";
import type { Prisma } from "@prisma/client";

import { feeOfferPauseMessage, readRiderFeeOfferPause, takeRiderOfflineForFees } from "@/lib/rider-fee-offer-pause";

export async function GET(request: Request) {
  const session = await getRiderSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.role !== "RIDER") {
    return NextResponse.json(
      { error: "Only riders can fetch rider stats." },
      { status: 403 },
    );
  }

  const checkedAt = new Date();
  const [active, delivered, rider, dashboard, feePause] = await Promise.all([
    db.booking.count({ where: { riderId: session.uid, status: { in: ["ACCEPTED", "PICKED_UP", "IN_TRANSIT"] } } }),
    db.booking.count({ where: { riderId: session.uid, status: "DELIVERED" } }),
    db.user.findUnique({ where: { id: session.uid }, include: { riderProfile: true, riderPresence: true } }),
    new URL(request.url).searchParams.get('dashboard') === '1' ? readDashboard(session.uid) : undefined,
    readRiderFeeOfferPause(db, session.uid, checkedAt),
  ]);
  if (feePause && rider?.riderPresence?.isOnline) await takeRiderOfflineForFees(db, session.uid, checkedAt);
  let available = 0;
  const cancellationPaused = offersPaused(rider?.riderPresence);
  const matchingReady = !feePause && !cancellationPaused && !!rider?.riderPresence?.isOnline && usableMatchingLocation(rider.riderPresence) && !!await db.customerPushSubscription.findFirst({where:{customerId:session.uid},select:{id:true}});
  if (matchingReady && rider?.riderPresence?.isOnline && !rider.isBanned && rider.riderProfile?.vehicleClass) {
    const approvals = await db.riderServiceApproval.findMany({ where: { userId: session.uid, vehicleClass: rider.riderProfile.vehicleClass, ...liveApprovalWhere() } });
    const candidates = await db.booking.findMany({
      where: { AND: [dispatchPaymentWhere, { NOT: staleRequestWhere() }, availableRequestWhere(session.uid)], vehicleClass: rider.riderProfile.vehicleClass, type: { in: [...new Set(approvals.map(a => a.service))] }, OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] },
      select: { type: true, vehicleClass: true, pickupLat: true, pickupLng: true, dropoffLat: true, dropoffLng: true },
    });
    available = candidates.filter(job => riderCoverageMatches(rider.riderCoverageAreas, job) && approvals.some(a => a.service === job.type && approvalCoversRoute(a, job))).length;
  }
  const earningsResult = await db.booking.aggregate({
    where: { riderId: session.uid, status: "DELIVERED", paymentMethod: "CASH" },
    _sum: { totalFare: true },
  });

  const online = { riderId: session.uid, status: "DELIVERED", paymentStatus: "PAID",
    paymentMethod: { not: "CASH" } } satisfies Prisma.BookingWhereInput;
  const [demoEarnings, fullyPaid, partlyPaid] = await db.$transaction([
    db.booking.aggregate({ where: online, _sum: { demoRiderEarnings: true } }),
    db.booking.aggregate({ where: { ...online, demoPayoutAt: { not: null } }, _sum: { demoRiderEarnings: true } }),
    db.paymentEvent.aggregate({
      where: { booking: { ...online, demoPayoutAt: null }, action: { in: [ONLINE_SHARE_PAID, REWARD_SHARE_PAID] } },
      _sum: { amount: true },
    }),
  ], { isolationLevel: "RepeatableRead" });
  const paidOut = (Math.round(Number(fullyPaid._sum.demoRiderEarnings ?? 0) * 100) +
    Math.round(Number(partlyPaid._sum.amount ?? 0) * 100)) / 100;
  const matchedOffers = !feePause && rider ? await db.booking.findMany({
    where: { riderId: session.uid, status: "MATCHED", OR: [{ assignmentExpiresAt: null }, { assignmentExpiresAt: { gt: new Date() } }] },
    select: { pickupLat: true, pickupLng: true, dropoffLat: true, dropoffLng: true },
  }) : [];
  return NextResponse.json({
    activeJobs: active,
    feePause,
    offeredJobs: rider ? matchedOffers.filter(job => riderCoverageMatches(rider.riderCoverageAreas, job)).length : 0,
    trackingRequired: !!await db.booking.findFirst({ where: { riderId: session.uid, status: { in: ['ACCEPTED', 'PICKED_UP', 'IN_TRANSIT'] } }, select: { id: true } }),
    matchingReady,
    matchingPauseReason: feePause ? feeOfferPauseMessage : cancellationPaused ? pauseMessage(rider!.riderPresence!.offerPausedUntil!) : !usableMatchingLocation(rider?.riderPresence) ? 'New offers paused. Open Rider and refresh your location.' : !matchingReady ? 'New offers paused. Enable notifications on this device.' : null,
    cancellation: await riderCancellationSummary(db, session.uid, new Date(), rider?.riderPresence ?? null),
    completedJobs: delivered,
    dashboard,
    availableJobs: available,
    rating: rider?.riderProfile?.rating ?? 5.0,
    totalDeliveries: rider?.riderProfile?.totalDeliveries ?? 0,
    isOnline: !feePause && (rider?.riderPresence?.isOnline ?? false),
    earnings: Number(earningsResult._sum.totalFare ?? 0),
    demoEarnings: Number(demoEarnings._sum.demoRiderEarnings ?? 0),
    demoPaidOut: paidOut,
    demoAwaitingPayout: Number(demoEarnings._sum.demoRiderEarnings?.minus(paidOut) ?? 0),
    vehicleClass: rider?.riderProfile?.vehicleClass,
    vehiclePlate: rider?.riderProfile?.vehiclePlate,
  });
}

async function readDashboard(riderId: string) {
  const day = cancellationDay(new Date());
  const days = Array.from({ length: 7 }, (_, index) => cancellationDay(new Date(day.start.getTime() - (6 - index) * 86_400_000)));
  const [completed, weeklyEarnings, recent] = await Promise.all([
    db.booking.count({ where: { riderId, status: 'DELIVERED', deliveredAt: { gte: day.start, lt: day.end } } }),
    readCashEarningsByDay(db, riderId, days),
    db.booking.findFirst({
      where: { riderId, status: { in: ['DELIVERED', 'CANCELLED'] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, refCode: true, type: true, status: true, dropoffLabel: true },
    }),
  ]);
  return { completed, cashEarned: weeklyEarnings.at(-1)?.earned ?? 0, weeklyEarnings, recent };
}
