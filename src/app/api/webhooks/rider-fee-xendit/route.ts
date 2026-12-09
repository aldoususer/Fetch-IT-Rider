import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { reconcileLiveFeeCheckout } from "@/lib/rider-fee-live-checkout";

export const maxDuration = 30;

export async function POST(request: Request) {
  const token = process.env.RIDER_FEE_XENDIT_WEBHOOK_TOKEN?.trim();
  const supplied = request.headers.get("x-callback-token");
  if (!token || !supplied || Buffer.byteLength(token) !== Buffer.byteLength(supplied) ||
    !timingSafeEqual(Buffer.from(token), Buffer.from(supplied))) return new Response(null, { status: 401 });

  const body = await request.json().catch(() => null);
  if (!["payment_session.completed", "payment_session.expired"].includes(body?.event)) return new Response(null, { status: 204 });
  const id = body?.data?.payment_session_id;
  const reference = body?.data?.reference_id;
  if (typeof reference !== "string" || !/^rider-fee-[0-9a-f-]{36}$/i.test(reference) ||
    typeof id !== "string" || !/^ps-[a-f0-9]{24}$/i.test(id)) return new Response(null, { status: 204 });

  try {
    const checkout = await db.riderFeeXenditCheckout.findUnique({ where: { providerSessionId: id } });
    if (!checkout || checkout.id !== reference) return new Response(null, { status: 404 });
    if (checkout.status === "PAID") return new Response(null, { status: 204 });
    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"rider-fee-xendit-live:" + checkout.riderId}, 0))::text`;
      const current = await tx.riderFeeXenditCheckout.findUniqueOrThrow({ where: { id: checkout.id } });
      return current.status === "PAID" ? { status: "PAID" } : reconcileLiveFeeCheckout(tx, current);
    }, { timeout: 20000, maxWait: 3000 });
    if (result.status === "PENDING" || (body.event === "payment_session.completed" && result.status !== "PAID")) {
      return new Response(null, { status: 503 });
    }
    return new Response(null, { status: 204 });
  } catch {
    console.warn("[rider-fee-xendit] Payment reconciliation will retry.");
    return new Response(null, { status: 503 });
  }
}
