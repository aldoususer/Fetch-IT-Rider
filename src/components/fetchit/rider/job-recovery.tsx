"use client";

import { Component, useEffect, useState, type ReactNode } from "react";
import type { RiderJob } from "@/lib/rider-workspace";

type JobState = Pick<RiderJob, "id" | "refCode" | "status" | "type" | "riderId">;

// Keep this boundary mounted while the active map unmounts and the receipt mounts.
export class JobRecovery extends Component<{ job: JobState | null; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidUpdate(previous: Readonly<{ job: JobState | null }>) {
    if (this.state.failed && previous.job && !this.props.job) this.setState({ failed: false });
  }
  render() {
    return this.state.failed && this.props.job ? <SavedJob job={this.props.job} /> : this.props.children;
  }
}

function SavedJob({ job }: { job: JobState }) {
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const completed = job.status === "DELIVERED" || status === "DELIVERED";
  useEffect(() => {
    if (completed) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let alive = true;
    async function check() {
      try {
        const response = await fetch("/api/bookings/" + encodeURIComponent(job.id), {
          cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const saved = (await response.json()).booking;
        if (saved?.id !== job.id || saved.riderId !== job.riderId || !saved.status) throw new Error();
        if (alive) setStatus(saved.status);
      } catch {
        if (alive) setStatus("UNKNOWN");
      } finally { clearTimeout(timer); }
    }
    void check();
    return () => { alive = false; clearTimeout(timer); controller.abort(); };
  }, [job.id, job.riderId, attempt, completed]);

  return <main className="mx-auto max-w-md space-y-4 px-6 py-12" role="status">
    <p>{job.refCode}</p>
    <h1 className="text-2xl font-bold">{completed ? (job.type === "RIDE" ? "Ride completed" : "Delivery completed")
      : !status ? "Checking booking…" : status === "UNKNOWN" ? "Couldn’t check your booking" : "Booking details unavailable"}</h1>
    {completed && <p>Saved. You can find the receipt in History.</p>}
    {status === "UNKNOWN" && !completed && <button className="min-h-12 underline" onClick={() => {
      setStatus(null); setAttempt(value => value + 1);
    }}>Check again</button>}
    <a className="flex min-h-12 items-center justify-center rounded-xl bg-emerald-900 font-semibold text-white"
      href={completed || status === "CANCELLED" ? "/?tab=history" : "/?tab=dashboard"}>
      {completed || status === "CANCELLED" ? "View history" : "Back to dashboard"}
    </a>
  </main>;
}
