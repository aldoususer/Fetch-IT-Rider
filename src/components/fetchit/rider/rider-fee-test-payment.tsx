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

  if (test && !pending && !url && !busy && maximum === 0 && !test.deadline) {
    return <>
      {(test.paidCents > 0 || test.latestPayment) && <details className="rd-money-details">
        <summary>Xendit test payments<span>{pesos.format(test.paidCents / 100)}</span></summary>
        <p>Test balance cleared. No money moved.</p>
        {test.latestPayment && <p className="break-all text-xs">Reference {test.latestPayment.reference}</p>}
      </details>}
      {feedback && <p role="status">{feedback}</p>}
    </>;
  }
  return <section className="rd-checkout" aria-labelledby="rider-fee-test-heading">
    <h3 className="font-semibold" id="rider-fee-test-heading">{live ? "Pay online" : "Xendit test mode"}</h3>
    {test && <><p className="mb-2 text-sm text-muted-foreground">Simulation only. No money moves.</p>
    {test.paidCents > 0 && <p className="mb-1">Test payments {pesos.format(test.paidCents / 100)}</p>}
    {test.deadline && <p className="mb-3 text-sm">
      {test.deadline.status === "overdue" ? "Overdue · " : ""}Test balance due <time dateTime={test.deadline.dueAt}>{formatFeeDeadline(test.deadline.dueAt)}</time>
      {test.deadline.status === "grace" && <span className="block">Grace until <time dateTime={test.deadline.graceEndsAt}>{formatFeeDeadline(test.deadline.graceEndsAt)}</time></span>}
    </p>}
    {test.latestPayment && <details className="break-all text-sm"><summary className="min-h-12 cursor-pointer py-3">Last test reference</summary>{test.latestPayment.reference}</details>}</>}
    {test && (pending || url || test.paidCents > 0 || maximum < 1 || maximum !== test.outstandingCents / 100) && <p>Test balance {pesos.format(test.outstandingCents / 100)}</p>}
    {pending || url ? <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {url && <Button asChild className="min-h-12"><a href={url} target="_blank" rel="noopener noreferrer">{live ? "Open Xendit checkout" : "Open Xendit test checkout"}</a></Button>}
        <Button type="button" variant="outline" className="min-h-12" disabled={busy} onClick={() => void send("check")}>{busy ? "Checking…" : live ? "Check payment" : "Check test payment"}</Button>
      </div>
      <p className="text-sm text-muted-foreground">Return here after checkout.</p>
    </div> : maximum >= 1 && (!live || live.enabled) && <form className="mt-2 grid gap-3" onSubmit={event => { event.preventDefault(); void send("start"); }}>
      <label className="grid min-w-0 flex-1 gap-1">{live ? "Amount (₱)" : "Test amount (₱)"}
        <input className="min-h-12 w-full min-w-0 rounded-md border bg-background px-3" inputMode="decimal" type="number" min="1" max={maximum} step="0.01"
          value={amount ?? maximum.toFixed(2)} onChange={event => setAmount(event.target.value)} disabled={busy} required />
      </label>
      <Button type="submit" className="min-h-12" disabled={busy}>{busy ? "Opening…" : live ? "Pay with Xendit" : "Pay with Xendit (test)"}</Button>
    </form>}
    {!pending && maximum > 0 && maximum < 1 && <p className="text-sm text-muted-foreground">{live ? "Online payments start at ₱1.00." : "Test payments start at ₱1.00."}</p>}

    {feedback && <p className="mt-2 text-sm" role="status">{feedback}</p>}
  </section>;
}
