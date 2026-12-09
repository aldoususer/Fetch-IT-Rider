import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getRiderSession, requireRider, RiderError, riderErrorResponse } from "@/lib/rider-access";
import { readCashFeeTotals } from "@/lib/rider-cash-fees";
import { amountInCents } from "@/lib/payment-policy";
import { checkRiderFeeTestSession, isRiderFeeTestEnabled, maxTestAmount, minTestAmount, startRiderFeeTestSession } from "@/lib/rider-fee-xendit";

import { pauseBeforeRiderFeeCredit } from "@/lib/rider-fee-offer-pause";

export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (request.headers.get("sec-fetch-site") === "cross-site" || (origin && new URL(origin).host !== request.headers.get("host"))) {
      throw new RiderError("This request is not allowed.", 403);
    }
    const session = await requireRider(await getRiderSession());
    if (!isRiderFeeTestEnabled(session.uid)) throw new RiderError("Xendit Test Mode is unavailable for this account.", 404);
    const body = await request.json().catch(() => null);
    if (body?.action !== "start" && body?.action !== "check") throw new RiderError("Choose a test payment action.", 400);

    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"rider-fee-xendit-test:" + session.uid}, 0))::text`;
      const checkout = await tx.riderFeeXenditTestCheckout.findFirst({ where: { riderId: session.uid, status: "PENDING" } });
      if (checkout) {
        const provider = await checkRiderFeeTestSession(checkout);
        if (provider.status === "ACTIVE") return { status: "PENDING", checkoutUrl: provider.url };
        if (provider.status === "COMPLETED") {
          await pauseBeforeRiderFeeCredit(tx, session.uid, "test");
          await tx.riderFeeXenditTestCheckout.update({
            where: { id: checkout.id },
            data: { status: "PAID", providerPaymentId: provider.paymentId, paidAt: new Date() },
          });
          return { status: "PAID" };
        }
        await tx.riderFeeXenditTestCheckout.update({ where: { id: checkout.id }, data: { status: "EXPIRED" } });
        return { status: "EXPIRED" };
      }
      if (body.action === "check") return { status: "NONE" };

      const amountCents = amountInCents(body.amount);
      if (amountCents === null || amountCents < minTestAmount || amountCents > maxTestAmount) {
        throw new RiderError("Enter a test payment from ₱1.00 to ₱100,000.00.", 422);
      }
      const [{feeCents}, real, test] = await Promise.all([
        readCashFeeTotals(tx, session.uid),
        tx.riderFeeRemittance.aggregate({ where: { riderId: session.uid }, _sum: { amount: true } }),
        tx.riderFeeXenditTestCheckout.aggregate({ where: { riderId: session.uid, status: "PAID" }, _sum: { amountCents: true } }),
      ]);
      const due = feeCents - Math.round(Number(real._sum.amount ?? 0) * 100) - (test._sum.amountCents ?? 0);
      if (amountCents > due) throw new RiderError("Enter an amount within the remaining test balance.", 409);

      const intent = { id: "rider-fee-test-" + randomUUID(), amountCents };
      const expiresAt = new Date(Date.now() + 30 * 60_000);
      const created = await startRiderFeeTestSession(intent, expiresAt);
      if (created.status !== "ACTIVE") throw new RiderError("Xendit did not open a test checkout.", 502);
      await tx.riderFeeXenditTestCheckout.create({
        data: { ...intent, riderId: session.uid, status: "PENDING", providerSessionId: created.id, expiresAt },
      });
      return { status: "PENDING", checkoutUrl: created.url };
    }, { timeout: 19000, maxWait: 3000 });
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return riderErrorResponse(error);
  }
}
