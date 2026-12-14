import { onlineFunding } from "./online-funding";
import { ONLINE_SHARE_PAID, REWARD_SHARE_PAID } from "./payout-shares";
import type { Prisma, PrismaClient } from "@prisma/client";
import { calculateCashFeeTotals } from "./rider-cash-fee-calculation";
import { riderFeeDeadline } from "./rider-fee-deadline";
import { readRiderFeeTestActivity } from "./rider-fee-xendit-ledger";

type CashPeriod = { start: Date; end: Date };

function readConfirmedCashBookings(db: Pick<Prisma.TransactionClient, "booking">, riderId: string, period?: CashPeriod) {
  return db.booking.findMany({
    where: {
      riderId,
      status: "DELIVERED",
      paymentMethod: "CASH",
      paymentStatus: "PAID",
      OR: [{ customerPaidAt: { not: null }, riderReceivedAt: { not: null } }, { type: "RIDE", rewardStamps: 20 }],
      ...(period && { deliveredAt: { gte: period.start, lt: period.end } }),
    },
    select: { id: true, type: true, totalFare: true, fareBreakdown: true, rewardDiscount: true, rewardStamps: true, customerPaidAmount: true, riderReceivedAmount: true, deliveredAt: true, demoPayoutAt: true, demoPayoutReference: true },
  });
}

export async function readCashFeeTotals(db: Pick<Prisma.TransactionClient, "booking">, riderId: string) {
  return calculateCashFeeTotals(await readConfirmedCashBookings(db, riderId));
}

export async function readCashEarningsByDay(db: Pick<Prisma.TransactionClient, "booking">, riderId: string, days: (CashPeriod & { day: string })[]) {
  if (!days.length) return [];
  const bookings = await readConfirmedCashBookings(db, riderId, { start: days[0].start, end: days[days.length - 1].end });
  return days.map(({ day, start, end }) => {
    const { collectedCents, feeCents, rewardCreditCents } = calculateCashFeeTotals(bookings.filter(({ deliveredAt }) => deliveredAt && deliveredAt >= start && deliveredAt < end));
    return { date: day, earned: (collectedCents - feeCents + rewardCreditCents) / 100 };
  });
}

export async function readRiderCashActivity(db: PrismaClient, riderId: string, page = 1, includeTest = false) {
  const pageSize = 20;
  return db.$transaction(async tx => {
    const bookings = await readConfirmedCashBookings(tx, riderId);
    const { collectedCents, feeCents, rewardCreditCents, faresNeedingReview, charges } = calculateCashFeeTotals(bookings);
    let rewardTestPaidCents = 0;
    let rewardTestPendingCents = 0;
    for (const booking of bookings) {
      if (!booking.demoPayoutReference?.startsWith("XENDIT-TEST-") || !booking.rewardDiscount.gt(0)) continue;
      const { rewardCreditCents: amount } = calculateCashFeeTotals([booking]);
      if (booking.demoPayoutAt) rewardTestPaidCents += amount;
      else rewardTestPendingCents += amount;
    }
    // Keep voucher funding separate from cash collected and the rider's fee debt.
    const onlineWhere = { riderId, status: "DELIVERED", paymentStatus: "PAID", paymentMethod: { not: "CASH" },
      currency: "PHP", demoPayoutAt: null, demoRiderEarnings: { gt: 0 } } satisfies Prisma.BookingWhereInput;
    const onlineTotal = await tx.booking.aggregate({ where: onlineWhere, _sum: { demoRiderEarnings: true } });
    const online = await tx.booking.findMany({
      where: { ...onlineWhere, rewardDiscount: { gt: 0 } },
      select: { demoRiderEarnings: true, rewardDiscount: true,
        paymentEvents: { where: { action: { in: [ONLINE_SHARE_PAID, REWARD_SHARE_PAID] } }, select: { action: true, amount: true } } },
    });
    let onlineCredits = 0;
    let paidShareCents = 0;
    for (const row of online) {
      if (!row.paymentEvents.some(event => event.action === REWARD_SHARE_PAID)) {
        onlineCredits += onlineFunding(row.demoRiderEarnings, row.rewardDiscount).rewardCents;
      }
      for (const event of row.paymentEvents) {
        paidShareCents += Math.round(Number(event.amount ?? 0) * 100);
      }
    }
    const ledger = await tx.riderFeeRemittance.aggregate({ where: { riderId }, _sum: { amount: true } });
    const remittedCents = Math.round(Number(ledger._sum.amount ?? 0) * 100);
    const outstanding = Math.max(0, feeCents - remittedCents) / 100;
    const test = includeTest ? await readRiderFeeTestActivity(tx, riderId, outstanding) : undefined;
    const starts = outstanding > 0 && charges.length ? await tx.bookingEvent.findMany({
      where: { bookingId: { in: charges.map(charge => charge.id) }, riderId, action: "STATUS_CHANGED", toStatus: "IN_TRANSIT" },
      orderBy: { createdAt: "asc" },
      distinct: ["bookingId"],
      select: { bookingId: true, createdAt: true },
    }) : [];
    const startedAt = new Map(starts.map(start => [start.bookingId, start.createdAt]));
    const datedCharges = charges.map(charge => ({ amountCents: charge.amountCents, startedAt: startedAt.get(charge.id) ?? null }));
    const history = await tx.riderFeeRemittance.findMany({
      where: { riderId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
      select: {
        id: true, amount: true, reference: true, createdAt: true, reason: true,
        reverses: { select: { reference: true } }, reversedBy: { select: { id: true } },
      },
    });
    return {
      collected: collectedCents / 100,
      riderEarnings: (collectedCents - feeCents + rewardCreditCents) / 100,
      rewardCredits: rewardCreditCents / 100,
      onlineAwaiting: (Math.round(Number(onlineTotal._sum.demoRiderEarnings ?? 0) * 100) - paidShareCents) / 100,
      onlineRewardCredits: onlineCredits / 100,
      rewardTestPaid: rewardTestPaidCents / 100,
      rewardTestPending: rewardTestPendingCents / 100,
      bookingFees: feeCents / 100,
      remitted: remittedCents / 100,
      outstanding,
      deadline: riderFeeDeadline(datedCharges, remittedCents),
      test: test && { ...test, deadline: riderFeeDeadline(datedCharges, remittedCents + test.paidCents) },
      credit: Math.max(0, remittedCents - feeCents) / 100,
      faresNeedingReview,
      hasMoreHistory: history.length > pageSize,
      history: history.slice(0, pageSize).map(({ amount, createdAt, reverses, reversedBy, ...entry }) => ({
        ...entry, amount: Number(amount), createdAt: createdAt.toISOString(),
        reversalOf: reverses?.reference ?? null, reversed: !!reversedBy,
      })),
    };
  }, { isolationLevel: "RepeatableRead" });
}

export type RiderCashActivityData = Awaited<ReturnType<typeof readRiderCashActivity>>;
