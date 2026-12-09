import type { Prisma } from "@prisma/client";
import { readFareSnapshot } from "./fare-policy";
import { amountInCents, cashDueForBooking, confirmationsMatch, rewardCoversFare } from "./payment-policy";

export type CashFeeBooking = {
  id: string;
  type: string;
  totalFare: Prisma.Decimal;
  fareBreakdown: Prisma.JsonValue;
  rewardDiscount: Prisma.Decimal;
  rewardStamps: number | null;
  customerPaidAmount: Prisma.Decimal | null;
  riderReceivedAmount: Prisma.Decimal | null;
};

export function calculateCashFeeTotals(bookings: CashFeeBooking[]) {
  let collectedCents = 0;
  let feeCents = 0;
  let rewardCreditCents = 0;
  let faresNeedingReview = 0;
  const charges: { id: string; amountCents: number }[] = [];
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
    const amountCents = Math.max(0, cash - transport);
    feeCents += amountCents;
    if (amountCents > 0) charges.push({ id: booking.id, amountCents });
    rewardCreditCents += Math.max(0, transport - cash);
  }
  return { collectedCents, feeCents, rewardCreditCents, faresNeedingReview, charges };
}
