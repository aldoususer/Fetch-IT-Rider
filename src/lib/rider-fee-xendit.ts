import { RiderError } from "./rider-access";
import { amountInCents } from "./payment-policy";

const sandboxHosts = ["dev.xen.to", "checkout-staging.xendit.co"];
const productionHosts = ["xen.to", "checkout.xendit.co"];
const sessionIdPattern = /^ps-[a-f0-9]{24}$/i;
const paymentIdPattern = /^py-[a-z0-9-]{1,80}$/i;
const minTestAmount = 100;
export const maxTestAmount = 10_000_000;
export { minTestAmount };

// Xendit bounds for PHP channels, in centavos.
const paymentChannels = [
  { code: "GCASH", min: 100, max: 10_000_000 },
  { code: "PAYMAYA", min: 100, max: 10_000_000 },
  { code: "GRABPAY", min: 100, max: 10_000_000 },
  { code: "QRPH", min: 100, max: 5_000_000 },
  { code: "CARDS", min: 2_000, max: 70_000_000 },
  { code: "BPI_DIRECT_DEBIT", min: 100, max: 50_000_000 },
  { code: "UBP_DIRECT_DEBIT", min: 100, max: 10_000_000 },
] as const;

function eligibleChannels(amountCents: number) {
  return paymentChannels.filter(({ min, max }) => amountCents >= min && amountCents <= max).map(({ code }) => code);
}

type Session = { id: string; status: "ACTIVE"; url: string }
  | { id: string; status: "COMPLETED"; paymentId: string; allowedChannels: readonly unknown[] }
  | { id: string; status: "EXPIRED" | "CANCELED" };
type Intent = { id: string; amountCents: number };

export function isRiderFeeTestEnabled(riderId: string) {
  const testKey = process.env.XENDIT_TEST_SECRET_KEY?.trim() ?? "";
  const allRiders = process.env.RIDER_FEE_XENDIT_TEST_ALL_RIDERS === "1";
  const designatedRider = process.env.RIDER_FEE_XENDIT_TEST_RIDER_ID?.trim();
  return Boolean(riderId && (allRiders || riderId === designatedRider) && /^xnd_development_[A-Za-z0-9+/=_-]+$/.test(testKey));
}

function checkoutUrl(value: unknown, live: boolean) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port
      && (live ? productionHosts : sandboxHosts).includes(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

export function riderFeeLiveKey() {
  const key = process.env.RIDER_FEE_XENDIT_LIVE_SECRET_KEY?.trim() ?? "";
  return /^xnd_production_[A-Za-z0-9+/=_-]+$/.test(key) ? key : null;
}

export function riderFeeLiveEnabled() {
  return Boolean(riderFeeLiveKey() && process.env.RIDER_FEE_XENDIT_WEBHOOK_TOKEN?.trim() &&
    process.env.RIDER_FEE_XENDIT_LIVE_ENABLED === "1");
}

async function request(path: string, body: object | undefined, live: boolean) {
  const key = live ? riderFeeLiveKey() : process.env.XENDIT_TEST_SECRET_KEY?.trim();
  if (!key || (!live && !/^xnd_development_[A-Za-z0-9+/=_-]+$/.test(key))) throw new RiderError("Xendit checkout is unavailable.", 503);
  let response: Response;
  try {
    response = await fetch("https://api.xendit.co" + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Basic " + Buffer.from(key + ":").toString("base64"), "Content-Type": "application/json", "api-version": "2024-11-11" },
      body: body && JSON.stringify(body),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new RiderError("Xendit did not respond. Try checking again.", 502);
  }
  if (!response.ok) throw new RiderError("Xendit could not process this checkout. Try again.", 502);
  return response.json().catch(() => null);
}

function verifySession(value: unknown, intent: Intent, live: boolean, sessionId?: string): Session {
  const data = value as Record<string, unknown> | null;
  const id = data?.payment_session_id;
  if (!data || typeof id !== "string" || !sessionIdPattern.test(id) || (sessionId && id !== sessionId)
      || data.reference_id !== intent.id || data.country !== "PH" || data.currency !== "PHP"
      || data.session_type !== "PAY" || data.mode !== "PAYMENT_LINK" || amountInCents(data.amount) !== intent.amountCents) {
    throw new RiderError("Xendit returned a session that did not match this checkout.", 502);
  }
  const status = data.status;
  if (status === "ACTIVE") {
    const url = checkoutUrl(data.payment_link_url, live);
    if (url) return { id, status, url };
  }
  if (status === "COMPLETED" && typeof data.payment_id === "string" && paymentIdPattern.test(data.payment_id)) {
    const allowedChannels = Array.isArray(data.allowed_payment_channels) ? data.allowed_payment_channels : ["GCASH"];
    return { id, status, paymentId: data.payment_id, allowedChannels };
  }
  if (status === "EXPIRED" || status === "CANCELED") return { id, status };
  throw new RiderError("Xendit has not returned a verifiable result yet.", 502);
}

export async function startRiderFeeTestSession(intent: Intent, expiresAt: Date, riderName?: string) {
  const live = riderName !== undefined;
  const origin = process.env.RIDER_FEE_XENDIT_RETURN_ORIGIN?.trim();
  const site = origin ? URL.parse(origin) : null;
  const returnUrl = site?.protocol === "https:" && !site.username && !site.password
    ? new URL("/?feePayment=return", site.origin).href
    : live ? "https://fetch-it-rider.vercel.app/?feePayment=return" : null;
  const names = riderName?.normalize("NFKD").replace(/[^A-Za-z0-9\s]/g, "").trim().split(/\s+/).filter(Boolean) ?? [];
  const surname = names.length > 1 ? names.pop() : undefined;
  const data = await request("/sessions", {
    reference_id: intent.id,
    customer: {
      reference_id: live ? intent.id.replaceAll("-", "") : intent.id,
      type: "INDIVIDUAL",
      individual_detail: { given_names: names.join(" ").slice(0, 100) || (live ? "Rider" : "Fetch"), surname: live ? surname?.slice(0, 100) : "Tester" },
    },
    session_type: "PAY",
    mode: "PAYMENT_LINK",
    capture_method: "AUTOMATIC",
    allow_save_payment_method: "DISABLED",
    amount: intent.amountCents / 100,
    currency: "PHP",
    country: "PH",
    ...(!live && { allowed_payment_channels: eligibleChannels(intent.amountCents) }),
    expires_at: expiresAt.toISOString(),
    description: live ? "Fetch-It rider booking fees" : "Fetch-It rider booking fees (test)",
    ...(returnUrl && { success_return_url: returnUrl, cancel_return_url: returnUrl }),
  }, live);
  return verifySession(data, intent, live);
}

export async function checkRiderFeeTestSession(intent: Intent & { providerSessionId: string }, live = false) {
  const sessionId = intent.providerSessionId;
  if (!sessionIdPattern.test(sessionId)) throw new RiderError("Invalid checkout.", 409);
  const session = verifySession(await request("/sessions/" + sessionId, undefined, live), intent, live, sessionId);
  if (session.status === "COMPLETED") {
    const payment = await request("/v3/payments/" + encodeURIComponent(session.paymentId), undefined, live);
    const capturedCents = Array.isArray(payment?.captures) ? payment.captures.reduce((sum: number, capture: { capture_amount?: unknown }) =>
      sum + (amountInCents(capture?.capture_amount) ?? 0), 0) : 0;
    if (payment?.payment_id !== session.paymentId || payment?.status !== "SUCCEEDED"
        || payment?.country !== "PH" || payment?.currency !== "PHP"
        || (live ? capturedCents !== intent.amountCents : !session.allowedChannels.includes(payment?.channel_code))
        || amountInCents(payment?.request_amount) !== intent.amountCents) {
      throw new RiderError("Xendit has not confirmed this payment yet. Check again shortly.", 502);
    }
  }
  return session;
}
