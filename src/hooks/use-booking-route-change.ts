'use client';

import { useRef, useState } from 'react';
import { useVisiblePoll } from './use-visible-poll';
import type { RouteChangeState } from '@/lib/route-change-types';

const empty: RouteChangeState = { latest: null, approved: null };

export function useBookingRouteChange(bookingId: string, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<{ key: string; data: RouteChangeState }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const generation = useRef(0);
  const path = '/api/bookings/' + encodeURIComponent(bookingId) + '/route-change';

  function record(data: RouteChangeState) {
    setSnapshot(previous => previous?.key === bookingId &&
      previous.data.latest?.id === data.latest?.id && previous.data.latest?.status === data.latest?.status &&
      previous.data.approved?.id === data.approved?.id ? previous : { key: bookingId, data });
  }

  async function read(signal?: AbortSignal) {
    if (pending.current) return;
    const version = generation.current;
    const response = await fetch(path, { cache: 'no-store', signal });
    if (!response.ok) throw new Error('Route request could not refresh.');
    const data: RouteChangeState = await response.json();
    if (!signal?.aborted && version === generation.current)
      record(data);
  }

  useVisiblePoll(enabled ? bookingId + ':route-change' : '', read, 4000);

  async function submit(method: 'POST' | 'PATCH', body: unknown) {
    if (pending.current || !enabled || !navigator.onLine) return false;
    pending.current = true;
    generation.current++;
    setError('');
    setBusy(true);
    try {
      const response = await fetch(path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error ?? 'Couldn’t save this route update. Check its status before retrying.');
      record(data);
      return true;
    } catch (failure) {
      setError(failure instanceof Error && failure.name !== 'TimeoutError' ? failure.message : 'Checking whether the route update was saved.');
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
      void read().catch(() => {});
    }
  }

  return { ...(enabled && snapshot?.key === bookingId ? snapshot.data : empty), busy, error, submit };
}
