"use client";
import { startBookingTiming } from '@/lib/booking-client-timing';
import { savedMutation } from '@/lib/booking-mutation-client';
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import type { PickupProgress as Progress } from "@/lib/pickup-progress";
export function PickupProgress({ bookingId, disabled = false, onActionFailure, onArrivalChange }: { bookingId: string; disabled?: boolean; onActionFailure?: () => void; onArrivalChange: (arrived: boolean) => void }) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const version = useRef(0);
  const arrived = progress?.stage === "ARRIVED";
  useEffect(() => onArrivalChange(arrived), [arrived, onArrivalChange]);
  async function refresh(signal?: AbortSignal) {
    if (pending.current) return;
    const request = ++version.current;
    try {
      const res = await fetch("/api/bookings/" + encodeURIComponent(bookingId) + "/pickup-progress", { cache: "no-store", signal });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.pickupProgress === undefined) throw new Error(data?.error || "Pickup progress couldn’t load. Please retry.");
      if (!signal?.aborted && request === version.current && !pending.current) { setProgress(data.pickupProgress); setLoaded(true); setError(""); }
    } catch (error) { if (!signal?.aborted && request === version.current) setError(error instanceof Error ? error.message : "Pickup progress couldn’t load."); throw error; }
  }
  useVisiblePoll(bookingId + ":pickup-progress", refresh, 5000);
  async function confirm(stage: "HEADING" | "ARRIVED") {
    if (pending.current || disabled) return;
    pending.current = true; version.current++; setBusy(true); setError("");
    const timing = startBookingTiming('pickup_progress');
    let outcome: 'confirmed' | 'recovered' | 'failed' | 'uncertain' = 'uncertain';
    let uncertain = true;
    try {
      const res = await fetch("/api/bookings/" + encodeURIComponent(bookingId) + "/pickup-progress", { method: "POST", headers: { "Content-Type": "application/json", ...timing.headers }, signal: AbortSignal.timeout(15000), body: JSON.stringify({ stage }) });
      timing.response(res); uncertain = res.ok || res.status >= 500;
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.pickupProgress) throw new Error(data?.error || "Pickup update could not be confirmed. Refresh its status before retrying.");
      setProgress(data.pickupProgress); setLoaded(true); outcome = 'confirmed';
    } catch (error) {
      if (uncertain) {
        const saved = await savedMutation<{ pickupProgress: Progress }>(`/api/bookings/${encodeURIComponent(bookingId)}/pickup-progress`, state => !!state.pickupProgress && (state.pickupProgress.stage === stage || state.pickupProgress.stage === 'ARRIVED'));
        if (saved) { setProgress(saved.pickupProgress); setLoaded(true); outcome = 'recovered'; return; }
      }
      outcome = uncertain ? 'uncertain' : 'failed'; setError(error instanceof Error && error.name !== "TimeoutError" ? error.message : "Pickup update could not be confirmed. Refresh its status before retrying."); onActionFailure?.();
    }
    finally { pending.current = false; setBusy(false); timing.finish(outcome); }
  }
  return <section className="rd-pickup-progress" aria-label="Pickup progress">
    <p role="status" className="rd-help">{arrived ? "Arrived at pickup" : progress?.stage === "HEADING" ? "Customer notified you’re on the way." : loaded && !progress ? "Pickup status changed. Check the booking again." : !progress && !error ? "Checking pickup status…" : ""}</p>
    {progress && !arrived && <div className="rd-action-row">
      <Button type="button" className="rd-service-action" disabled={busy || disabled} onClick={() => void confirm("ARRIVED")}>{busy ? "Updating pickup…" : "I’ve arrived at pickup"}</Button>
      {progress.stage === "ACCEPTED" && <Button type="button" variant="outline" className="rd-heading-action" disabled={busy || disabled} onClick={() => void confirm("HEADING")}>On my way</Button>}
    </div>}
    {error && <div role="alert" className="space-y-2 text-sm"><p>{error}</p><Button type="button" variant="outline" disabled={busy || disabled} onClick={() => void refresh().catch(() => {})}>Refresh pickup progress</Button></div>}
  </section>;
}
