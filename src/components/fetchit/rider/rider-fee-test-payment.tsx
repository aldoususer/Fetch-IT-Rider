"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { RiderFeeTestActivity } from "@/lib/rider-fee-xendit-ledger";

const pesos = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

export function RiderFeeTestPayment({ activity, onUpdate }: { activity: RiderFeeTestActivity; onUpdate: () => void }) {
  const [amount, setAmount] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const pending = activity.pendingCents !== null;
  const maximum = Math.min(activity.outstandingCents / 100, 100000);

  const checkPendingPayment = useEffectEvent(() => {
    if ((pending || url) && !document.hidden) void send("check");
  });

  useEffect(() => {
    const checkOnReturn = () => checkPendingPayment();
    checkOnReturn();
    document.addEventListener("visibilitychange", checkOnReturn);
    window.addEventListener("focus", checkOnReturn);
    return () => {
      document.removeEventListener("visibilitychange", checkOnReturn);
      window.removeEventListener("focus", checkOnReturn);
    };
  }, []);

  async function send(action: "start" | "check") {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setFeedback("");
    try {
      const response = await fetch("/api/rider/fee-test-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, amount: amount ?? maximum.toFixed(2) }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "Couldn’t check the test payment. Try again.");
      setUrl(data.status === "PENDING" ? data.checkoutUrl : "");
      setFeedback(data.status === "PAID" ? "Test payment confirmed." : data.status === "EXPIRED"
        ? "This checkout ended. You can start a new one."
        : data.status === "PENDING" ? ""
        : "There’s no pending test payment.");
      if (action === "start" || data.status !== "PENDING") onUpdate();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Couldn’t check the test payment. Try again.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <section className="mt-4 rounded-xl border bg-background p-4" aria-labelledby="rider-fee-test-heading">
    <h3 className="font-semibold" id="rider-fee-test-heading">Xendit Test Mode</h3>
    <p className="mt-1 text-sm text-muted-foreground">Test payments update the test balance only. No money moves.</p>
    <dl className="my-3 space-y-2">
      <div className="flex flex-wrap justify-between gap-x-3"><dt>Test payments</dt><dd>{pesos.format(activity.paidCents / 100)}</dd></div>
      <div className="flex flex-wrap justify-between gap-x-3 font-semibold"><dt>Test balance due</dt><dd>{pesos.format(activity.outstandingCents / 100)}</dd></div>
    </dl>
    {activity.latestPayment && <p className="mb-3 break-all text-xs text-muted-foreground">Latest Xendit test reference {activity.latestPayment.reference}</p>}
    {pending || url ? <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {url && <Button asChild className="min-h-12"><a href={url} target="_blank" rel="noopener noreferrer">Open Xendit test checkout</a></Button>}
        <Button type="button" variant="outline" className="min-h-12" disabled={busy} onClick={() => void send("check")}>{busy ? "Checking…" : "Check test payment"}</Button>
      </div>
      <p className="text-sm text-muted-foreground">After checkout, return to this Rider tab. We’ll check your test balance.</p>
    </div> : maximum >= 1 && <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void send("start"); }}>
      <label className="grid gap-1">Test amount (₱)
        <input className="min-h-12 w-36 rounded-md border bg-background px-3" inputMode="decimal" type="number" min="1" max={maximum} step="0.01"
          value={amount ?? maximum.toFixed(2)} onChange={event => setAmount(event.target.value)} disabled={busy} required />
      </label>
      <Button type="submit" className="min-h-12" disabled={busy}>{busy ? "Opening…" : "Pay with Xendit"}</Button>
    </form>}
    {!pending && maximum > 0 && maximum < 1 && <p className="text-sm text-muted-foreground">GCash test payments start at ₱1.00.</p>}
    {feedback && <p className="mt-2 text-sm" role="status">{feedback}</p>}
  </section>;
}
