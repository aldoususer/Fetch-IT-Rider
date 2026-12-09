"use client";

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RiderProfileDetails, type RiderProfileData } from '../shared/rider-profile';
import { RiderCoveragePicker } from './rider-coverage-picker';

export function RiderAccountProfile({ open, onOpenChange, showReviews = false }: { open: boolean; onOpenChange: (open: boolean) => void; showReviews?: boolean }) {
  const [profile, setProfile] = useState<(RiderProfileData & { coverageAreas: string[] }) | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setProfile(null); setError('');
      void (async () => {
        try {
          const response = await fetch('/api/rider/profile', { cache: 'no-store', signal: controller.signal });
          const data = await response.json();
          if (!response.ok || !data.profile) throw new Error(data.error || 'Could not load your rider profile.');
          if (!controller.signal.aborted) setProfile(data.profile);
        } catch (failure) { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not load your rider profile.'); }
      })();
    });
    return () => controller.abort();
  }, [open, attempt]);
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="w-[calc(100vw-2rem)] sm:max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto"><DialogHeader><DialogTitle>Rider profile</DialogTitle><DialogDescription>Your vehicle, approved services and customer ratings.</DialogDescription></DialogHeader>{profile ? <><RiderProfileDetails profile={profile} reviewsEndpoint="/api/rider/profile/reviews" reviewsInitiallyOpen={showReviews}/><CoverageEditor areas={profile.coverageAreas}/></> : error ? <div role="alert"><p className="text-sm text-destructive">{error}</p><Button variant="outline" className="mt-3" onClick={() => setAttempt(value => value + 1)}>Retry</Button></div> : <p role="status" className="text-sm text-muted-foreground">Loading your rider profile…</p>}</DialogContent></Dialog>;
}

function CoverageEditor({ areas }: { areas: string[] }) {
  const [saved, setSaved] = useState(areas);
  const [selected, setSelected] = useState(areas);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  async function save() {
    setBusy(true);
    setFeedback('');
    try {
      const response = await fetch('/api/rider/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coverageAreas: selected }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Could not save service coverage.');
      setSaved(result.coverageAreas);
      setSelected(result.coverageAreas);
      setFeedback('Service coverage saved.');
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Could not save service coverage.');
    } finally { setBusy(false); }
  }
  return <section className="space-y-3 border-t pt-4">
    <RiderCoveragePicker selected={selected} onChange={setSelected} disabled={busy}/>
    <Button type="button" className="min-h-12" disabled={busy || selected.join() === saved.join()} onClick={() => void save()}>{busy ? 'Saving…' : 'Save coverage'}</Button>
    {feedback && <p role="status" className="text-sm">{feedback}</p>}
  </section>;
}
