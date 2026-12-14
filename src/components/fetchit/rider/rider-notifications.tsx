'use client';
import { useRef, useState } from 'react';
import { Bell, CircleAlert, CircleCheck, LoaderCircle, Settings, Trash2, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { useRiderAlerts } from '@/hooks/use-rider-alerts';
import { useToast } from '@/hooks/use-toast';
import { isRiderPayoutAlert, type RiderAlert } from '@/lib/rider-alerts';
import { SlowRequestFeedback } from '../shared/slow-request-feedback';
import { RiderServiceBadge, riderServiceForReference } from './rider-service';

export function RiderNotifications({ alerts, onOpen }: { alerts: ReturnType<typeof useRiderAlerts>; onOpen: (item: RiderAlert, beforeOpen: () => void) => Promise<void> }) {
  const [open, setOpen] = useState(false), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const openingBooking = useRef(false);
  const [reading, setReading] = useState(false);
  const [feedback, setFeedback] = useState<'read' | 'deleted' | 'cleared' | null>(null);
  const readPending = useRef(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletePending = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const { toast } = useToast();
  const actionsDisabled = busy || reading || deleting;
  const hasItems = alerts.items.length > 0;
  const connecting = alerts.connection.status === 'checking' || alerts.connection.status === 'reconnecting';
  const offline = alerts.connection.status === 'offline';
  const pendingMessage = deleting ? 'Deleting notifications…' : busy ? 'Opening booking…' : reading ? 'Marking notifications as read…' : '';
  const successMessage = feedback === 'cleared' ? 'All notifications deleted' : feedback === 'deleted' ? 'Notification deleted' : 'Notifications marked as read';
  const emptyMessage = feedback === 'deleted' || feedback === 'cleared'
    ? { title: successMessage, detail: 'Job and payout updates will appear here.', Icon: CircleCheck }
    : connecting ? { title: 'Checking for updates…', Icon: LoaderCircle }
    : offline ? { title: 'You’re offline', detail: 'Reconnect to check for new notifications.', Icon: WifiOff }
    : { title: 'You’re all caught up', detail: 'Job and payout updates will appear here.', Icon: Bell };

  async function markAllRead() {
    if (readPending.current) return;
    readPending.current = true;
    setReading(true);
    setError('');
    setFeedback(null);
    try {
      await alerts.markRead();
      setFeedback('read');
    } catch {
      setError('Couldn’t mark notifications as read. Try again.');
    } finally {
      readPending.current = false;
      setReading(false);
    }
  }

  async function deleteNotifications(item?: RiderAlert) {
    if (deletePending.current) return;
    deletePending.current = true;
    setDeleting(true);
    setError('');
    setFeedback(null);
    try {
      await alerts.deleteNotifications(item);
      setConfirmClear(false);
      setFeedback(item ? 'deleted' : 'cleared');
      title.current?.focus({ preventScroll: true });
    } catch {
      setError(item ? 'Couldn’t delete this notification. Try again.' : 'Couldn’t delete all notifications. Try again.');
    } finally {
      deletePending.current = false;
      setDeleting(false);
    }
  }

  return <Dialog open={open} onOpenChange={value => {
    if (!value) setConfirmClear(false);
    if (value && !actionsDisabled) {
      setFeedback(null);
      setError('');
    }
    setOpen(value);
  }}>
    <DialogTrigger asChild>
      <Button size="icon" variant="outline" className="rd-notification-bell" aria-label={`Notifications${alerts.unread ? `, ${alerts.unread} unread` : ''}`}><Bell size={19}/>{alerts.unread > 0 && <span>{alerts.unread > 99 ? '99+' : alerts.unread}</span>}</Button>
    </DialogTrigger>
    <DialogContent className="rd-alert-dialog" onOpenAutoFocus={event => {
      event.preventDefault();
      title.current?.focus({ preventScroll: true });
    }} onCloseAutoFocus={event => {
      if (openingBooking.current) event.preventDefault();
      openingBooking.current = false;
    }}>
      <DialogHeader>
        <DialogTitle ref={title} tabIndex={-1}>Notifications</DialogTitle>
        <DialogDescription className="sr-only">Job and payout updates, and alert settings.</DialogDescription>
        <Button size="icon" variant="ghost" aria-label="Notification settings" aria-expanded={settingsOpen} aria-controls="rider-notification-settings" onClick={()=>setSettingsOpen(value=>!value)}><Settings size={18} aria-hidden="true"/></Button>
      </DialogHeader>
      {hasItems && <div className="rd-alert-toolbar">
        <Button size="sm" variant="outline" disabled={!alerts.unread || actionsDisabled || confirmClear} onClick={() => void markAllRead()}>Mark all as read</Button>
        <Button size="sm" variant="ghost" className="text-destructive" disabled={actionsDisabled || confirmClear} aria-expanded={confirmClear} onClick={() => { setError(''); setFeedback(null); setConfirmClear(true); }}>Delete all</Button>
      </div>}
      <div className="rd-alert-body">
      <div role="status" aria-atomic="true" className={pendingMessage || (!hasItems && !error) || (feedback && !error) ? undefined : 'sr-only'}>
        {pendingMessage ? <p className="rd-alert-feedback"><LoaderCircle size={17} className="rd-alert-spinner" aria-hidden="true"/>{pendingMessage}</p>
          : !hasItems && !error ? <div className="rd-alert-empty">
            <span className="rd-alert-empty-icon"><emptyMessage.Icon size={21} className={connecting && !feedback ? 'rd-alert-spinner' : undefined} aria-hidden="true"/></span>
            <strong>{emptyMessage.title}</strong>
            {emptyMessage.detail && <p>{emptyMessage.detail}</p>}
          </div> : feedback && !error && <p className="rd-alert-feedback is-success"><CircleCheck size={17} aria-hidden="true"/>{successMessage}</p>}
      </div>
      {error && <p role="alert" className="rd-alert-feedback is-error"><CircleAlert size={17} aria-hidden="true"/>{error}</p>}
      {confirmClear && <section className="rd-alert-confirm" aria-label="Confirm deletion">
        <p>Delete all notifications?</p>
        <div className="rd-alert-toolbar">
          <Button size="sm" variant="outline" disabled={deleting} onClick={() => setConfirmClear(false)}>Cancel</Button>
          <Button size="sm" variant="destructive" disabled={deleting} onClick={() => void deleteNotifications()}>Delete all notifications</Button>
        </div>
      </section>}
      {settingsOpen && <section id="rider-notification-settings" className="rd-alert-settings" aria-label="Notification settings"><h3>Background alerts{!alerts.settingsLoading && <span className="rd-help"> · {alerts.browserEnabled ? 'On' : 'Off'}</span>}</h3><p>{alerts.browserEnabled ? 'Turning alerts off takes this device offline.' : 'Get job offers and cancellations when Rider is closed.'}</p><Button variant="outline" disabled={alerts.settingsBusy || alerts.settingsLoading} onClick={async () => {
        setError(''); setFeedback(null); try { if (alerts.browserEnabled) await alerts.disableBrowser(); else await alerts.enableBrowser(); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Couldn’t update background alerts.'); }
      }}>{alerts.settingsLoading ? 'Checking alerts…' : alerts.settingsBusy ? 'Updating…' : alerts.browserEnabled ? 'Turn off background alerts' : 'Enable background alerts'}</Button><details><summary>Device and scheduled reminders</summary><p>On iPhone or iPad, add Rider to your Home Screen and open it there before enabling alerts. Scheduled reminders update while the app is open.</p></details></section>}
      {hasItems && !pendingMessage && !feedback && !error && (offline || connecting) && <p role="status" className="rd-help">{offline ? 'Offline · Showing saved updates' : 'Checking for updates…'}</p>}
      {actionsDisabled && <SlowRequestFeedback message="This is taking longer than usual. Check your connection; the app will confirm whether the change was saved."/>}
      {hasItems && <div className="rd-alert-list">{alerts.items.map(item => {
        const service = item.type === 'DELIVERY' || item.type === 'RIDE' ? item.type : riderServiceForReference(item.refCode);
        return <div key={item.id} data-service={service} className={`rd-alert-item ${item.read ? '' : 'is-unread'}`}>
          <button type="button" disabled={actionsDisabled || confirmClear} className="rd-alert-open" onClick={async () => {
        if (pending.current) return; pending.current = true; setBusy(true); setError(''); setFeedback(null);
        try {
          await onOpen(item, () => {
            openingBooking.current = true;
            setOpen(false);
          });
          void alerts.markRead(item.id).catch(() => toast({ title: 'Couldn’t mark the notification as read' }));
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : 'Couldn’t open this booking.');
        } finally {
          pending.current = false;
          setBusy(false);
        }
        }}>{!isRiderPayoutAlert(item) && <RiderServiceBadge type={service}/>}<strong>{item.title}{!item.read && <span aria-label="Unread"> ●</span>}</strong><span>{item.refCode} · {item.body}</span><small>{new Date(item.createdAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })} · PH time</small></button>
          <Button type="button" size="icon" variant="ghost" className="rd-alert-delete text-destructive" aria-label={`Delete notification for ${item.refCode}`} title="Delete notification" disabled={actionsDisabled || confirmClear} onClick={() => void deleteNotifications(item)}><Trash2 size={17} aria-hidden="true"/></Button>
        </div>;
      })}</div>}
      </div>
    </DialogContent>
  </Dialog>;
}
