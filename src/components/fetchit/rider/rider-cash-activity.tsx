"use client";

import { useState } from "react";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { Button } from "@/components/ui/button";
import type { RiderCashActivityData } from "@/lib/rider-cash-fees";

const pesos = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const time = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" });

export function RiderCashActivity({ riderId }: { riderId: string }) {
  const [page, setPage] = useState(1);
  const [loaded, setLoaded] = useState<{ page: number; totals: RiderCashActivityData } | null>(null);
  const sync = useVisiblePoll(`${riderId}:cash-activity:${page}`, async signal => {
    const response = await fetch("/api/rider/cash-activity?page=" + page, { cache: "no-store", signal });
    if (!response.ok) throw new Error("Cash activity unavailable");
    const values: RiderCashActivityData = await response.json();
    if (!signal.aborted) setLoaded({ page, totals: values });
  }, 30000);

  const offline = sync.status === "offline";
  const unavailable = sync.status === "reconnecting";
  const totals = loaded?.totals;
  const switchingPage = loaded?.page !== page;
  return <section className="mx-4 mb-4 rounded-xl border bg-muted/30 p-4 text-sm" aria-label="Cash earnings">
    <h2 className="font-semibold">Cash earnings</h2>
    {totals ? <>
      <dl className="mt-3 space-y-2">
        <div className="flex flex-wrap justify-between gap-x-3 font-semibold">
          <dt>You earned</dt><dd className="tabular-nums">{pesos.format(totals.riderEarnings)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-3 text-muted-foreground">
          <dt>Cash collected</dt><dd className="tabular-nums">{pesos.format(totals.collected)}</dd>
        </div>
        {totals.rewardCredits > 0 && <div className="flex flex-wrap justify-between gap-x-3 text-muted-foreground">
          <dt>Fetch-It reward credits accrued</dt><dd className="tabular-nums">{pesos.format(totals.rewardCredits)}</dd>
        </div>}
      </dl>
      <h3 className="mt-4 border-t pt-3 font-semibold">Fetch-It booking fees</h3>
      <dl className="mt-2 space-y-2">
        <div className="flex flex-wrap justify-between gap-x-3">
          <dt>Fees accrued</dt><dd className="tabular-nums">{pesos.format(totals.bookingFees)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-3">
          <dt>Already remitted</dt><dd className="tabular-nums">{pesos.format(totals.remitted)}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-3 font-semibold">
          <dt>Outstanding balance</dt><dd className="tabular-nums">{pesos.format(totals.outstanding)}</dd>
        </div>
        {totals.credit > 0 && <div className="flex flex-wrap justify-between gap-x-3">
          <dt>Credit balance</dt><dd className="tabular-nums">{pesos.format(totals.credit)}</dd>
        </div>}
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">Totals cover all confirmed, completed cash jobs and the payments Fetch-It has recorded.</p>
      {totals.rewardCredits > 0 && <p className="mt-2 text-xs text-muted-foreground">Reward credits are the portion of your earnings covered by Fetch-It. Contact support for payout details.</p>}
      {totals.faresNeedingReview > 0 && <p className="mt-2 text-xs text-muted-foreground">Some cash bookings need payment or fare details verified before they can be included.</p>}
      <details className="mt-3">
        <summary className="min-h-12 cursor-pointer py-3 font-medium">Remittance history</summary>
        {switchingPage ? <p role="status">{offline || unavailable ? "This page couldn’t load." : "Loading remittances…"}</p> : totals.history.length === 0 ? <p className="text-muted-foreground">No remittances on this page.</p> : <>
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
        {(page > 1 || totals.hasMoreHistory) && <nav className="mt-2 flex flex-wrap items-center gap-2" aria-label="Remittance history pages">
          <Button type="button" variant="outline" className="min-h-12" disabled={page === 1} onClick={() => setPage(value => value - 1)}>Previous</Button>
          <span className="text-xs text-muted-foreground">Page {page}</span>
          <Button type="button" variant="outline" className="min-h-12" disabled={switchingPage || !totals.hasMoreHistory || page === 10000} onClick={() => setPage(value => value + 1)}>Next</Button>
        </nav>}
      </details>
    </> : !offline && !unavailable && <p className="mt-2 text-muted-foreground" role="status">Checking cash earnings…</p>}
    {(offline || unavailable) && <p className="mt-2 text-muted-foreground" role="status">
      {totals ? "Showing the last totals. We’ll check again when connected." : "Can’t check cash earnings right now. We’ll retry when connected."}
    </p>}
  </section>;
}
