'use client';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';

// Keep the authenticated release endpoint and its locked ownership checks.
export function DeclineOffer({ id, disabled, onDeclined, onBusyChange }: {
  id: string; disabled?: boolean; onDeclined: () => void; onBusyChange: (busy: boolean) => void;
}) {
  const pending = useRef(false);
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function decline() {
    if (disabled || pending.current) return;
    pending.current = true; setBusy(true); onBusyChange(true); setError('');
    try {
      const response = await fetch(`/api/bookings/${encodeURIComponent(id)}/release`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Rider declined the unaccepted offer.', offerOnly: true }), signal: AbortSignal.timeout(15000),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || 'Couldn’t decline this offer. Refresh jobs and try again.');
      setOpen(false);
      toast({ title: 'Offer declined' });
      onDeclined();
    } catch (failure) { setError(failure instanceof Error && failure.name !== 'TimeoutError' ? failure.message : 'Decline could not be confirmed. Refresh jobs to check the offer.'); }
    finally { pending.current = false; setBusy(false); onBusyChange(false); }
  }
  return <Dialog open={open} onOpenChange={value => { if (!pending.current) { setOpen(value); setError(''); } }}>
    <DialogTrigger asChild><Button variant="outline" disabled={disabled || busy}>Decline offer</Button></DialogTrigger>
    <DialogContent showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>Decline this offer?</DialogTitle>
        <DialogDescription>Fetch-It can offer this booking to another rider.</DialogDescription>
      </DialogHeader>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {disabled && !busy && !error && <p className="text-sm text-muted-foreground" role="status">This offer is currently unavailable.</p>}
      <DialogFooter>
        <Button className="min-h-12" variant="outline" autoFocus disabled={busy} onClick={() => { setOpen(false); setError(''); }}>Keep offer</Button>
        <Button className="min-h-12" variant="destructive" disabled={disabled || busy} onClick={() => void decline()}>{busy ? 'Declining offer…' : 'Decline offer'}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
