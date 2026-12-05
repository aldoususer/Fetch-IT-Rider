import type { Prisma } from "@prisma/client";

type CheckoutReader = Pick<Prisma.TransactionClient, "riderFeeXenditTestCheckout">;

export async function readRiderFeeTestActivity(db: CheckoutReader, riderId: string, realOutstanding: number) {
  const [paid, pending, latestPayment] = await Promise.all([
    db.riderFeeXenditTestCheckout.aggregate({ where: { riderId, status: "PAID" }, _sum: { amountCents: true } }),
    db.riderFeeXenditTestCheckout.findFirst({ where: { riderId, status: "PENDING" }, select: { amountCents: true } }),
    db.riderFeeXenditTestCheckout.findFirst({
      where: { riderId, status: "PAID" }, orderBy: [{ paidAt: "desc" }, { id: "desc" }],
      select: { providerPaymentId: true, amountCents: true, paidAt: true },
    }),
  ]);
  const paidCents = paid._sum.amountCents ?? 0;
  return {
    paidCents,
    outstandingCents: Math.max(0, Math.round(realOutstanding * 100) - paidCents),
    pendingCents: pending?.amountCents ?? null,
    latestPayment: latestPayment?.paidAt ? {
      reference: latestPayment.providerPaymentId,
      amountCents: latestPayment.amountCents,
      paidAt: latestPayment.paidAt.toISOString(),
    } : null,
  };
}

export type RiderFeeTestActivity = Awaited<ReturnType<typeof readRiderFeeTestActivity>>;
