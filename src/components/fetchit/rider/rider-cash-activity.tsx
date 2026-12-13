"use client";

import { useState } from "react";
import { Wallet } from "lucide-react";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { Button } from "@/components/ui/button";
import type { RiderCashActivityData } from "@/lib/rider-cash-fees";
import { formatFeeDeadline } from "@/lib/rider-fee-deadline";
import { RiderFeePayment } from "./rider-fee-test-payment";

const pesos = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const time = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" });
type CashActivity = RiderCashActivityData & { live?: { enabled: boolean; pendingCents: number | null } };

export function RiderCashActivity({ riderId, onPaymentUpdate }: { riderId: string; onPaymentUpdate: () => void }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ page: number; totals: CashActivity } | null>(null);
  const sync = useVisiblePoll(`${riderId}:cash-activity:${page}:${revision}`, async signal => {
    const response = await fetch("/api/rider/cash-activity?page=" + page, { cache: "no-store", signal });
    if (!response.ok) throw new Error("Cash activity unavailable");
    const values: CashActivity = await response.json();
    if (!signal.aborted) setLoaded({ page, totals: values });
  }, 30000);

  function refreshPayment() {
    setRevision(value => value + 1);
    onPaymentUpdate();
  }

  const offline = sync.status === "offline";
  const unavailable = sync.status === "reconnecting";
  const totals = loaded?.totals;
  const switchingPage = loaded?.page !== page;
  return <section aria-label="Cash earnings">
    {totals ? <>
      <div className="rd-drive-card rd-earn-hero">
        <div><h2>You earned</h2><strong className="rd-earn-total">{pesos.format(totals.riderEarnings)}</strong><p>After Fetch-It booking fees</p></div>
        <Wallet className="rd-drive-icon" size={28} aria-hidden="true"/>
      </div>
      <div className="rd-panel-columns rd-earn-columns">
        <section aria-labelledby="rider-booking-fees">
          <div className="rd-section-title"><h2 id="rider-booking-fees">Fetch-It booking fees</h2></div>
          <div className="rd-fee-panel">
            <dl className="rd-fee-lead"><dt>Amount due to Fetch-It</dt><dd>{pesos.format(totals.outstanding)}</dd></dl>
            {totals.deadline && <p className="mb-3 text-sm">
              {totals.deadline.status === "overdue" ? "Overdue · " : ""}Due <time dateTime={totals.deadline.dueAt}>{formatFeeDeadline(totals.deadline.dueAt)}</time>
              {totals.deadline.status === "grace" && <span className="block">Grace until <time dateTime={totals.deadline.graceEndsAt}>{formatFeeDeadline(totals.deadline.graceEndsAt)}</time></span>}
            </p>}
            <dl className="rd-fee-lines">
              <div><dt>Cash collected</dt><dd>{pesos.format(totals.collected)}</dd></div>
              {totals.rewardCredits > 0 && <div><dt>Fetch-It reward credits accrued</dt><dd>{pesos.format(totals.rewardCredits)}</dd></div>}
              {totals.rewardTestPending > 0 && <div><dt>Reward test payout pending</dt><dd>{pesos.format(totals.rewardTestPending)}</dd></div>}
              {totals.rewardTestPaid > 0 && <div><dt>Reward test payout confirmed</dt><dd>{pesos.format(totals.rewardTestPaid)}</dd></div>}
              <div><dt>Fees accrued</dt><dd>{pesos.format(totals.bookingFees)}</dd></div>
              <div><dt>Paid to Fetch-It</dt><dd>{pesos.format(totals.remitted)}</dd></div>
              {totals.credit > 0 && <div><dt>Credit balance</dt><dd>{pesos.format(totals.credit)}</dd></div>}
            </dl>
            {totals.bookingFees > 0 && <progress className="rd-fee-progress" aria-label="Booking fees paid" max={totals.bookingFees} value={Math.min(totals.bookingFees, Math.max(0, totals.remitted))}/>}
            {totals.live && (totals.outstanding > 0 || totals.live.pendingCents !== null) &&
              <RiderFeePayment key="live" live={{ ...totals.live, outstanding: totals.outstanding }} onUpdate={refreshPayment} />}
            {totals.test && <RiderFeePayment key="test" test={totals.test} onUpdate={refreshPayment} />}
            {totals.outstanding > 0 && <details className="rd-pay-help">
              <summary>Other ways to pay</summary>
              <p>Contact Fetch-It for payment instructions. Keep your receipt or transfer reference so your payment can be recorded.</p>
              <a href="mailto:fetchitsupport@gmail.com?subject=Rider%20booking%20fee%20payment">Email Fetch-It support</a>
            </details>}
            {totals.faresNeedingReview > 0 && <p className="mt-2 text-sm text-muted-foreground">Some cash bookings need payment or fare details verified before they can be included.</p>}
            {totals.rewardCredits > 0 && <p className="mt-2 text-sm text-muted-foreground">Fetch-It covers the reward-funded portion of your earnings. Contact support for payout details.</p>}
          </div>
        </section>
        <section aria-labelledby="rider-payments-heading">
          <div className="rd-section-title"><h2 id="rider-payments-heading">Payments to Fetch-It</h2></div>
          <div className="rd-fee-panel">
        {switchingPage ? <p role="status">{offline || unavailable ? "This page couldn’t load." : "Loading payments…"}</p> : totals.history.length === 0 ? <p className="text-muted-foreground">No payments recorded yet.</p> : <>
          <p className="mb-2 text-xs text-muted-foreground">Philippine time</p>
          <ul className="divide-y">
            {totals.history.map(entry => <li key={entry.id} className="py-2">
              <div className="flex flex-wrap justify-between gap-x-3">
                <span className="min-w-0 break-all">{entry.reversalOf ? "Reversal of " + entry.reversalOf : entry.reference}{entry.reversed ? " · Reversed" : ""}</span>
                <strong className="tabular-nums">{pesos.format(entry.amount)}</strong>
              </div>
              <time className="text-xs text-muted-foreground" dateTime={entry.createdAt}>{time.format(new Date(entry.createdAt))}</time>
              {entry.reason && <p className="break-words text-xs text-muted-foreground">{entry.reason}</p>}
            </li>)}
          </ul>
        </>}
        {(page > 1 || totals.hasMoreHistory) && <nav className="mt-2 flex flex-wrap items-center gap-2" aria-label="Payment history pages">
          <Button type="button" variant="outline" className="min-h-12" disabled={page === 1} onClick={() => setPage(value => value - 1)}>Previous</Button>
          <span className="text-xs text-muted-foreground">Page {page}</span>
          <Button type="button" variant="outline" className="min-h-12" disabled={switchingPage || !totals.hasMoreHistory || page === 10000} onClick={() => setPage(value => value + 1)}>Next</Button>
        </nav>}
          </div>
        </section>
      </div>
    </> : !offline && !unavailable && <p className="mt-2 text-muted-foreground" role="status">Checking cash earnings…</p>}
    {(offline || unavailable) && <p className="mt-2 text-muted-foreground" role="status">
      {totals ? "Showing the last totals. We’ll check again when connected." : "Can’t check cash earnings right now. We’ll retry when connected."}
    </p>}
  </section>;
}
