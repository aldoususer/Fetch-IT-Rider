import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getRiderSession, requireRider, RiderError, riderErrorResponse } from "@/lib/rider-access";
import { readCashFeeTotals } from "@/lib/rider-cash-fees";
import { amountInCents } from "@/lib/payment-policy";
import { reconcileLiveFeeCheckout } from "@/lib/rider-fee-live-checkout";
import { riderFeeLiveEnabled, riderFeeLiveKey, startRiderFeeTestSession } from "@/lib/rider-fee-xendit";

export const maxDuration = 30;

export async function POST(request: NextRequest) {
  try {
    if (request.headers.get("origin") !== request.nextUrl.origin || request.headers.get("sec-fetch-site") === "cross-site") {
      throw new RiderError("This request is not allowed.", 403);
    }
    const rider = await requireRider(await getRiderSession());
    const body = await request.json().catch(() => null);
    if (body?.action !== "start" && body?.action !== "check") throw new RiderError("Choose a payment action.", 400);
    if (!riderFeeLiveKey()) throw new RiderError("Xendit checkout is temporarily unavailable.", 503);

    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"rider-fee-xendit-live:" + rider.uid}, 0))::text`;
      const pending = await tx.riderFeeXenditCheckout.findFirst({ where: { riderId: rider.uid, status: "PENDING" } });
      if (pending) return reconcileLiveFeeCheckout(tx, pending);
      if (body.action === "check") return { status: "NONE" };
      if (!riderFeeLiveEnabled()) throw new RiderError("Xendit checkout is temporarily unavailable.", 503);

      const amountCents = amountInCents(body.amount);
      if (amountCents === null || amountCents < 100 || amountCents > 10_000_000) {
        throw new RiderError("Enter a payment from ₱1.00 to ₱100,000.00.", 422);
      }
      const [totals, remittances] = await Promise.all([
        readCashFeeTotals(tx, rider.uid),
        tx.riderFeeRemittance.aggregate({ where: { riderId: rider.uid }, _sum: { amount: true } }),
      ]);
      if (amountCents > totals.feeCents - Math.round(Number(remittances._sum.amount ?? 0) * 100)) {
        throw new RiderError("Enter an amount within your current balance.", 409);
      }

      const intent = { id: "rider-fee-" + randomUUID(), amountCents };
      const expiresAt = new Date(Date.now() + 30 * 60_000);
      const created = await startRiderFeeTestSession(intent, expiresAt, rider.name);
      if (created.status !== "ACTIVE") throw new RiderError("Xendit did not open a checkout.", 502);
      await tx.riderFeeXenditCheckout.create({
        data: { ...intent, riderId: rider.uid, status: "PENDING", providerSessionId: created.id, expiresAt },
      });
      return { status: "PENDING", checkoutUrl: created.url };
    }, { timeout: 20000, maxWait: 3000 });
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return riderErrorResponse(error);
  }
}
