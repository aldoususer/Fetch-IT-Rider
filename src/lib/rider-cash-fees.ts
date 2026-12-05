import type { Prisma, PrismaClient } from "@prisma/client";
import { readFareSnapshot } from "./fare-policy";
import { amountInCents, cashDueForBooking, confirmationsMatch, rewardCoversFare } from "./payment-policy";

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
    select: { type: true, totalFare: true, fareBreakdown: true, rewardDiscount: true, rewardStamps: true, customerPaidAmount: true, riderReceivedAmount: true, deliveredAt: true },
  });
}

function summarizeCashBookings(bookings: Awaited<ReturnType<typeof readConfirmedCashBookings>>) {
  let collectedCents = 0;
  let feeCents = 0;
  let rewardCreditCents = 0;
  let faresNeedingReview = 0;
  for (const booking of bookings) {
    const total = booking.totalFare.toString();
    const cents = amountInCents(total);
    const cashDue = cashDueForBooking(total, booking.rewardDiscount);
    const rewardPaid = booking.type === "RIDE" && rewardCoversFare(booking);
    if (cents === null || (!rewardPaid && !confirmationsMatch(booking.customerPaidAmount?.toString(), booking.riderReceivedAmount?.toString(), cashDue))) {
      faresNeedingReview++;
      continue;
    }
    const breakdown = booking.fareBreakdown;
    const fare = readFareSnapshot(breakdown, total);
    if (!fare && breakdown && typeof breakdown === "object" && ("pricingVersion" in breakdown || "bookingFee" in breakdown)) {
      faresNeedingReview++;
      continue;
    }
    const cash = Math.round(cashDue * 100);
    const transport = cents - Math.round((fare?.bookingFee ?? 0) * 100);
    collectedCents += cash;
    feeCents += Math.max(0, cash - transport);
    rewardCreditCents += Math.max(0, transport - cash);
  }
  return { collectedCents, feeCents, rewardCreditCents, faresNeedingReview };
}

export async function readCashFeeTotals(db: Pick<Prisma.TransactionClient, "booking">, riderId: string) {
  return summarizeCashBookings(await readConfirmedCashBookings(db, riderId));
}

export async function readCashEarningsByDay(db: Pick<Prisma.TransactionClient, "booking">, riderId: string, days: (CashPeriod & { day: string })[]) {
  if (!days.length) return [];
  const bookings = await readConfirmedCashBookings(db, riderId, { start: days[0].start, end: days[days.length - 1].end });
  return days.map(({ day, start, end }) => {
    const { collectedCents, feeCents, rewardCreditCents } = summarizeCashBookings(bookings.filter(({ deliveredAt }) => deliveredAt && deliveredAt >= start && deliveredAt < end));
    return { date: day, earned: (collectedCents - feeCents + rewardCreditCents) / 100 };
  });
}

export async function readRiderCashActivity(db: PrismaClient, riderId: string, page = 1) {
  const pageSize = 20;
  return db.$transaction(async tx => {
    const { collectedCents, feeCents, rewardCreditCents, faresNeedingReview } = await readCashFeeTotals(tx, riderId);
    const ledger = await tx.riderFeeRemittance.aggregate({ where: { riderId }, _sum: { amount: true } });
    const remittedCents = Math.round(Number(ledger._sum.amount ?? 0) * 100);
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
      bookingFees: feeCents / 100,
      remitted: remittedCents / 100,
      outstanding: Math.max(0, feeCents - remittedCents) / 100,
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
