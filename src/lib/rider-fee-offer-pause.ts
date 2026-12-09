import type { Prisma } from "@prisma/client";
import { calculateCashFeeTotals, type CashFeeBooking } from "./rider-cash-fee-calculation";
import { RIDER_FEE_PAUSE_AFTER_MS } from "./rider-fee-deadline";

type FeePauseMode = "actual" | "test";
export type RiderFeeOfferPause = { mode: FeePauseMode; overdueCents: number };
type FeeInputs = CashFeeBooking & { riderId: string; paidCents: bigint; mode: FeePauseMode };
type FeeReader = Pick<Prisma.TransactionClient, "$queryRaw">;

export const feeOfferPauseMessage = "Pay your overdue Fetch-It fees before going online or accepting new jobs.";

export async function readRiderFeeOfferPauses(db: FeeReader, riderIds: string[], now = new Date()) {
  const pauses = new Map<string, RiderFeeOfferPause>();
  if (!riderIds.length) return pauses;
  const localMode = process.env.LOCAL_RIDER_LAB === "1" && process.env.NODE_ENV !== "production" && !process.env.VERCEL
    ? process.env.RIDER_FEE_OFFER_PAUSE_MODE : null;
  const includeTest = localMode === "test" ? true : localMode === "actual" ? false : null;
  const cutoff = new Date(now.getTime() - RIDER_FEE_PAUSE_AFTER_MS);
  const rows = await db.$queryRaw<FeeInputs[]>`SELECT * FROM "readOverdueRiderFeeInputs"(${riderIds}::text[], ${cutoff}::timestamp(3), ${includeTest}::boolean)`;
  const byRider = new Map<string, FeeInputs[]>();
  for (const row of rows) {
    const bookings = byRider.get(row.riderId);
    if (bookings) bookings.push(row);
    else byRider.set(row.riderId, [row]);
  }
  for (const [riderId, bookings] of byRider) {
    const overdueCents = calculateCashFeeTotals(bookings).feeCents - Math.max(0, Number(bookings[0].paidCents));
    if (overdueCents > 0) pauses.set(riderId, { mode: bookings[0].mode, overdueCents });
  }
  return pauses;
}

export async function readRiderFeeOfferPause(db: FeeReader, riderId: string, now = new Date()) {
  return (await readRiderFeeOfferPauses(db, [riderId], now)).get(riderId) ?? null;
}

export async function takeRiderOfflineForFees(db: Pick<Prisma.TransactionClient, "riderPresence">, riderId: string, checkedAt: Date) {
  await db.riderPresence.updateMany({
    where: { userId: riderId, isOnline: true, OR: [{ onlineAt: null }, { onlineAt: { lte: checkedAt } }] },
    data: { isOnline: false },
  });
}

export async function pauseBeforeRiderFeeCredit(tx: Prisma.TransactionClient, riderId: string, credit: FeePauseMode) {
  // Keep a rider offline after settlement even if they paid before opening Rider.
  // Availability and reservation take the same lock.
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${riderId} FOR UPDATE`;
  const now = new Date();
  const pause = await readRiderFeeOfferPause(tx, riderId, now);
  if (pause && (credit === "actual" || pause.mode === "test")) await takeRiderOfflineForFees(tx, riderId, now);
}
