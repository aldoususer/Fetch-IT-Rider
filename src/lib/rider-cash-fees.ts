import type { Prisma, PrismaClient } from "@prisma/client";
import { readFareSnapshot } from "./fare-policy";
import { amountInCents, confirmationsMatch } from "./payment-policy";

export async function readCashFeeTotals(db: Pick<Prisma.TransactionClient, "booking">, riderId: string) {
  const bookings = await db.booking.findMany({
    where: {
      riderId,
      status: "DELIVERED",
      paymentMethod: "CASH",
      paymentStatus: "PAID",
      customerPaidAt: { not: null },
      riderReceivedAt: { not: null },
    },
    select: { totalFare: true, fareBreakdown: true, customerPaidAmount: true, riderReceivedAmount: true },
  });
  let collectedCents = 0;
  let feeCents = 0;
  let faresNeedingReview = 0;
  for (const booking of bookings) {
    const total = booking.totalFare.toString();
    const cents = amountInCents(total);
    if (cents === null || !confirmationsMatch(booking.customerPaidAmount?.toString(), booking.riderReceivedAmount?.toString(), total)) {
      faresNeedingReview++;
      continue;
    }
    const breakdown = booking.fareBreakdown;
    const fare = readFareSnapshot(breakdown, total);
    if (!fare && breakdown && typeof breakdown === "object" && ("pricingVersion" in breakdown || "bookingFee" in breakdown)) {
      faresNeedingReview++;
      continue;
    }
    // Legacy fares have no separately recorded fee.
    collectedCents += cents;
    feeCents += Math.round((fare?.bookingFee ?? 0) * 100);
  }
  return { collectedCents, feeCents, faresNeedingReview };
}

export async function readRiderCashActivity(db: PrismaClient, riderId: string, page = 1) {
  const pageSize = 20;
  return db.$transaction(async tx => {
    const { collectedCents, feeCents, faresNeedingReview } = await readCashFeeTotals(tx, riderId);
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
      riderEarnings: (collectedCents - feeCents) / 100,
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
