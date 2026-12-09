"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { RiderFeeTestActivity } from "@/lib/rider-fee-xendit-ledger";
import { formatFeeDeadline, type RiderFeeDeadline } from "@/lib/rider-fee-deadline";

const pesos = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });

type Props = { onUpdate: () => void } & (
  { test: RiderFeeTestActivity & { deadline: RiderFeeDeadline | null }; live?: never } |
  { test?: never; live: { outstanding: number; pendingCents: number | null; enabled: boolean } }
);

export function RiderFeePayment({ test, live, onUpdate }: Props) {
  const [amount, setAmount] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const pending = (live ? live.pendingCents : test.pendingCents) !== null;
  const maximum = Math.min(live ? live.outstanding : test.outstandingCents / 100, 100000);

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
      const response = await fetch(live ? "/api/rider/fee-payment" : "/api/rider/fee-test-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, amount: amount ?? maximum.toFixed(2) }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "Couldn’t check the payment. Try again.");
      setUrl(data.status === "PENDING" ? data.checkoutUrl : "");
      setFeedback(data.status === "PAID" ? (live ? "Payment confirmed." : "Test payment confirmed.") : data.status === "EXPIRED"
        ? "This checkout ended. You can start a new one."
        : data.status === "PENDING" ? ""
        : "There’s no pending payment.");
      if (action === "start" || data.status !== "PENDING") onUpdate();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Couldn’t check the payment. Try again.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <section className="mt-4 rounded-xl border bg-background p-4" aria-labelledby="rider-fee-test-heading">
    <h3 className="font-semibold" id="rider-fee-test-heading">{live ? "Pay booking fees online" : "Xendit Test Mode"}</h3>
    {test && <><p className="mt-1 text-sm text-muted-foreground">Test payments update the test balance only. No money moves.</p>
    <dl className="my-3 space-y-2">
      <div className="flex flex-wrap justify-between gap-x-3"><dt>Test payments</dt><dd>{pesos.format(test.paidCents / 100)}</dd></div>
      <div className="flex flex-wrap justify-between gap-x-3 font-semibold"><dt>Test balance due</dt><dd>{pesos.format(test.outstandingCents / 100)}</dd></div>
    </dl>
    {test.deadline && <p className="mb-3 text-sm">
      {test.deadline.status === "overdue" ? "Overdue · " : ""}Test balance due <time dateTime={test.deadline.dueAt}>{formatFeeDeadline(test.deadline.dueAt)}</time>
      {test.deadline.status === "grace" && <span className="block">Grace until <time dateTime={test.deadline.graceEndsAt}>{formatFeeDeadline(test.deadline.graceEndsAt)}</time></span>}
    </p>}
    {test.latestPayment && <p className="mb-3 break-all text-xs text-muted-foreground">Latest Xendit test reference {test.latestPayment.reference}</p>}</>}
    {pending || url ? <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {url && <Button asChild className="min-h-12"><a href={url} target="_blank" rel="noopener noreferrer">{live ? "Open Xendit checkout" : "Open Xendit test checkout"}</a></Button>}
        <Button type="button" variant="outline" className="min-h-12" disabled={busy} onClick={() => void send("check")}>{busy ? "Checking…" : live ? "Check payment" : "Check test payment"}</Button>
      </div>
      <p className="text-sm text-muted-foreground">Return to Rider after checkout to see the updated balance.</p>
    </div> : maximum >= 1 && (!live || live.enabled) && <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void send("start"); }}>
      <label className="grid gap-1">{live ? "Amount (₱)" : "Test amount (₱)"}
        <input className="min-h-12 w-36 rounded-md border bg-background px-3" inputMode="decimal" type="number" min="1" max={maximum} step="0.01"
          value={amount ?? maximum.toFixed(2)} onChange={event => setAmount(event.target.value)} disabled={busy} required />
      </label>
      <Button type="submit" className="min-h-12" disabled={busy}>{busy ? "Opening…" : live ? "Pay with Xendit" : "Pay with Xendit (test)"}</Button>
    </form>}
    {!pending && maximum > 0 && maximum < 1 && <p className="text-sm text-muted-foreground">{live ? "Online payments start at ₱1.00." : "Test payments start at ₱1.00."}</p>}
    {test && !pending && maximum === 0 && <p className="text-sm text-muted-foreground">No test balance due.</p>}
    {feedback && <p className="mt-2 text-sm" role="status">{feedback}</p>}
  </section>;
}
