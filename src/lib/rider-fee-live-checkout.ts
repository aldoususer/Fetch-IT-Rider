import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { RiderError } from "./rider-access";
import { checkRiderFeeTestSession } from "./rider-fee-xendit";

import { pauseBeforeRiderFeeCredit } from "./rider-fee-offer-pause";

export async function readLiveFeeCheckout(riderId: string) {
  const checkout = await db.riderFeeXenditCheckout.findFirst({
    where: { riderId, status: "PENDING" },
    select: { amountCents: true },
  });
  return checkout?.amountCents ?? null;
}

export async function reconcileLiveFeeCheckout(tx: Prisma.TransactionClient, checkout: {
  id: string; riderId: string; amountCents: number; providerSessionId: string;
}) {
  const result = await checkRiderFeeTestSession(checkout, true);
  if (result.status === "ACTIVE") return { status: "PENDING", checkoutUrl: result.url };
  if (result.status === "COMPLETED") {
    await pauseBeforeRiderFeeCredit(tx, checkout.riderId, "actual");
    const [row] = await tx.$queryRaw<{ credited: boolean }[]>`SELECT "creditRiderFeeXendit"(${checkout.id}, ${result.paymentId}) AS credited`;
    if (!row?.credited) throw new RiderError("The payment could not be credited. Contact Fetch-It support.", 409);
    return { status: "PAID" };
  }
  await tx.riderFeeXenditCheckout.updateMany({
    where: { id: checkout.id, status: "PENDING" },
    data: { status: "EXPIRED" },
  });
  return { status: "EXPIRED" };
}
