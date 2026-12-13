"use client";
import { startBookingTiming } from "@/lib/booking-client-timing";
import { readProofDraft, removeProofDraft, retainActiveProofDrafts } from '@/lib/proof-drafts';
import { savedMutation } from "@/lib/booking-mutation-client";
import { isQaRider } from '@/lib/qa-dispatch';
import { GoOnlineDialog } from './go-online-dialog';
import { OfferCountdown } from './offer-countdown';
import { acceptRiderBooking, type AcceptancePhase } from '@/lib/rider-acceptance-client';
import { rememberRiderLocation, type RiderFix } from '@/lib/rider-location-client';
import { useRiderNavigation, type RiderTab } from "@/hooks/use-rider-navigation";
import { useBookingRecovery } from "@/hooks/use-booking-recovery";
import { useRiderAlerts } from "@/hooks/use-rider-alerts";
import { RiderNotifications } from "./rider-notifications";
import type { RiderAlert } from "@/lib/rider-alerts";
import { PickupProgress } from "./pickup-progress";
import type { PickupProgress as SavedPickupProgress } from "@/lib/pickup-progress";
import { PickupQrScanner } from "./pickup-qr-scanner";
import { BrowserLocation } from "./browser-location";
import type { RiderProfileData } from "../shared/rider-profile";
import { RiderAccountProfile } from "./rider-account-profile";
import { SlowRequestFeedback } from "../shared/slow-request-feedback";
import { ProofCapture, type ProofState } from "./proof-capture";
import { riderEarningsForBooking } from "@/lib/fare-policy";
import { cashDueForBooking } from "@/lib/payment-policy";
import { rideConfirmationError } from "@/lib/ride-confirmation-policy";
import { validRoutePoint } from "@/lib/road-routing";

// Rider dashboard — stats header, available jobs feed, active job tracker
// with ride pickup OTP verification and delivery e-POD (signature + photo).

import { createPortal } from "react-dom";
import type { RiderFeeOfferPause } from "@/lib/rider-fee-offer-pause";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Package,
  Navigation,
  Clock,
  Star,
  Loader2,
  Phone,
  CheckCircle2,
  AlertCircle,
  CircleDot,
  ShieldCheck,
  Wallet,
  PowerCircle,
  Activity,
  RefreshCw,
  ChevronDown,
  X,
  Users,
  Copy,
  Smartphone,
  ArrowRight,
  LayoutDashboard,
  Radio,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RiderServiceBadge } from "./rider-service";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useVisiblePoll } from "@/hooks/use-visible-poll";
import { useAppStore, type AuthUser } from "@/lib/store";
import {
  VEHICLES,
  statusLabel,
  type BookingStatus,
} from "@/lib/constants";
import { cn } from "@/lib/utils";
import { FetchItLogo } from "../shared/logo";
import { PaymentCard, type PaymentAction } from "../shared/payment-card";
import { ReleaseBooking } from "../shared/release-booking";
import { StatusBadge } from "../shared/status-badge";
import { JobRouteMap } from "./job-route-map";
import { ProfileMenu } from "../shared/profile-menu";
import { JobHistoryRow, JobHistorySummary } from './job-history';
import { JobPreview } from './job-preview';
import { availabilityLabel, filterHistoryJobs, historyJobTime, isHistoryJob, isUpcomingJob, jobTiming, nextJobStop, pickupCodeFeedback, mergeRiderJob, type RiderJob } from '@/lib/rider-workspace';
import { ArrowLeft } from 'lucide-react';
import { EMPTY_HISTORY_FILTERS, HistoryFilters, type RiderHistoryFilters } from './history-filters';
import { CancellationNotice } from './cancellation-notice';
import type { CancellationSummary } from '@/lib/rider-cancellation-policy';
import { riderNextAction } from '@/lib/rider-next-action';
import { CustomerConfirmationChecklist } from './customer-confirmation-checklist';
import { RiderCashActivity } from './rider-cash-activity';
import { WeeklyEarnings, type DailyEarnings } from './weekly-earnings';
import "./rider-workspace.css";
import "./rider-four-tabs.css";

interface RiderStats {
  feePause?: RiderFeeOfferPause | null;
  cancellation?: CancellationSummary;
  activeJobs: number;
  offeredJobs?: number;
  completedJobs: number;
  availableJobs: number;
  rating: number;
  totalDeliveries: number;
  isOnline: boolean;
  trackingRequired?: boolean;
  matchingReady?: boolean;
  matchingPauseReason?: string;
  demoEarnings: number;
  demoPaidOut: number;
  demoAwaitingPayout: number;
  vehicleClass: string | null;
  vehiclePlate: string | null;
  dashboard?: {
    completed: number;
    cashEarned: number;
    weeklyEarnings?: DailyEarnings[];
    recent: Pick<Job, 'id' | 'refCode' | 'type' | 'status' | 'dropoffLabel'> | null;
  };
}

type Job = RiderJob;

type JobTab = "available" | "active" | "history";
const dock = [
  { tab: 'dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { tab: 'available', label: 'Job requests', Icon: Radio },
  { tab: 'history', label: 'History', Icon: Clock },
  { tab: 'earnings', label: 'Earnings', Icon: Wallet },
] as const;
const pesos = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });
const dayLabel = new Intl.DateTimeFormat('en-PH', { dateStyle: 'full', timeZone: 'Asia/Manila' });
const historyDayLabel = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' });

function riderShare(job: Job) {
  return riderEarningsForBooking(job);
}

export function RiderDashboard() {
  const user = useAppStore((s) => s.user) as AuthUser | null;
  const qaId = user && isQaRider(user.id) ? user.id : undefined;
  const logout = useAppStore((s) => s.logout);
  const refreshUser = useAppStore((s) => s.refreshUser);
  const { toast } = useToast();

  const alerts = useRiderAlerts(user?.id ?? "");
  const statusLock = useRef(false);
  const [testPin, setTestPin] = useState<RiderFix | null>(null);
  const [onlineSetupOpen, setOnlineSetupOpen] = useState(false);
  const [profile, setProfile] = useState<RiderProfileData | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [statsError, setStatsError] = useState('');
  const [connected, setConnected] = useState(true);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyFilter, setHistoryFilter] = useState('ALL');
  const [historyDate, setHistoryDate] = useState('');
  const detailDirty = useRef(false);
  const navigationRequest = useRef(0);
  const knownJobs = useRef(new Map<string, Job>());
  const restoreScroll = useRef<number | null>(null);
  const lastJobTrigger = useRef<HTMLElement | null>(null);
  const workspaceHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const update = () => setConnected(navigator.onLine);
    update(); window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  const [statusPending, setStatusPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [stats, setStats] = useState<RiderStats | null>(null);
  const feePause = stats?.feePause;
  const [tab, setTab] = useState<RiderTab>("dashboard");
  const [jobLists, setJobLists] = useState<Partial<Record<string, Job[]>>>({});
  const [jobsCheckedAt, setJobsCheckedAt] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<Job | null>(null);
  const [pickupProgress, setPickupProgress] = useState<{ jobId: string; stage: SavedPickupProgress['stage'] | null } | null>(null);
  const [riderDropoffJobId, setRiderDropoffJobId] = useState<string | null>(null);
  const activeJobId = activeJob?.id;
  const pickupStage = pickupProgress?.jobId === activeJobId ? pickupProgress?.stage : null;
  const riderAtDropoff = !!activeJobId && riderDropoffJobId === activeJobId;
  const dropoffStorageKey = user?.id ? `fetchit:rider-dropoff:${user.id}` : null;
  useEffect(() => {
    try { setRiderDropoffJobId(dropoffStorageKey ? sessionStorage.getItem(dropoffStorageKey) : null); }
    catch { setRiderDropoffJobId(null); }
  }, [dropoffStorageKey]);
  const onPickupStageChange = useCallback((stage: SavedPickupProgress['stage'] | null) => {
    if (activeJobId) setPickupProgress({ jobId: activeJobId, stage });
  }, [activeJobId]);
  function markRiderAtDropoff() {
    if (!activeJobId) return;
    setRiderDropoffJobId(activeJobId);
    try { if (dropoffStorageKey) sessionStorage.setItem(dropoffStorageKey, activeJobId); }
    catch { /* The current tab still shows the selected stage. */ }
  }
  const [jobErrors, setJobErrors] = useState<Partial<Record<string, string>>>({});
  useEffect(() => {
    if (user?.id && activeJob && (isHistoryJob(activeJob) || activeJob.riderId !== user.id)) void removeProofDraft(user.id, activeJob.id).catch(() => {});
  }, [user?.id, activeJob?.id, activeJob?.status, activeJob?.riderId]);
  const jobsRequest = useRef(0);
  const statsRequest = useRef(0);
  const statsActiveCount = useRef<number | null>(null);
  const jobTab: JobTab | null = tab === 'dashboard' ? 'active' : tab === 'earnings' ? null : tab;
  const dashboardSelected = tab === 'dashboard';
  const requestedHistoryDate = jobTab === 'history' ? historyDate : '';
  const requestedHistoryStatus = jobTab === 'history' ? historyFilter : 'ALL';
  const listKey = jobTab === 'history' ? `history:${requestedHistoryStatus}:${requestedHistoryDate}` : jobTab ?? '';
  const jobs = jobLists[listKey] ?? [];
  function applyHistoryFilters(filters: RiderHistoryFilters) {
    setHistoryFilter(filters.status); setHistoryDate(filters.date);
  }
  function clearHistoryFilters() { applyHistoryFilters(EMPTY_HISTORY_FILTERS); setHistoryQuery(''); }
  // Only a tab's first load uses skeletons. Refreshes preserve its existing
  // cards and their mounted state, including any open job actions.
  const loading = jobLists[listKey] === undefined && !jobErrors[listKey];

  const loadStats = useCallback(async (signal?: AbortSignal) => {
    const request = ++statsRequest.current;
    try {
      const res = await fetch(dashboardSelected ? "/api/rider/stats?dashboard=1" : "/api/rider/stats", { cache: "no-store", signal });
      const data = await res.json();
      if (!res.ok || typeof data.isOnline !== 'boolean') throw new Error("Stats unavailable");
      if (!signal?.aborted && request === statsRequest.current) { statsActiveCount.current = data.activeJobs; setStats(data); setStatsError(''); }
    } catch { if (!signal?.aborted && request === statsRequest.current) setStatsError('Couldn’t check availability. Retry before changing your status.'); }
  }, [dashboardSelected]);

  const loadJobs = useCallback(async (signal?: AbortSignal) => {
    if (!jobTab) return;
    const request = ++jobsRequest.current;
    try {
      const query = new URLSearchParams({ filter: jobTab });
      if (requestedHistoryDate) { query.set('date', requestedHistoryDate); query.set('dateBasis', 'finished'); }
      if (requestedHistoryStatus !== 'ALL') query.set('historyStatus', requestedHistoryStatus);
      const path = jobTab === "available" ? "/api/rider/available?includeMatched=true" : "/api/bookings?" + query;
      const res = await fetch(path, { cache: "no-store", signal });
      const data = await res.json().catch(()=>null);
      if (!res.ok) throw new Error(res.status===401?'Your session expired. Sign in again to refresh jobs.':res.status===403?data?.error||'Your rider account cannot access these jobs. Contact support.':'Jobs are temporarily unavailable. Please try again.');
      if (signal?.aborted || request !== jobsRequest.current) return;
      const latest = jobTab === "available" ? data?.jobs : data?.bookings;
      if (!Array.isArray(latest)) throw new Error("Jobs are temporarily unavailable. Please try again.");
      setJobLists(previous => ({ ...previous, [listKey]: latest as Job[] }));
      setJobsCheckedAt(new Date().toISOString());
      setJobErrors(previous => ({ ...previous, [listKey]: undefined }));
      if (jobTab === "active") {
        if (user?.id && latest.length < 100) void retainActiveProofDrafts(user.id, latest).catch(() => {});
        // The active feed is fresher than a slower stats request. Update the
        // count with the cards and discard any older stats response in flight.
        const count = latest.filter(job => ['ACCEPTED', 'PICKED_UP', 'IN_TRANSIT'].includes(job.status)).length;
        if (statsActiveCount.current !== null && statsActiveCount.current !== count) {
          statsRequest.current++; statsActiveCount.current = count;
          setStats(previous => previous ? { ...previous, activeJobs: count } : previous);
        }
      }
      if (jobTab === "active") setActiveJob(previous => {
        if (!previous || isHistoryJob(previous)) return previous;
        const incoming = latest.find(job => job.id === previous.id);
        return incoming ? mergeRiderJob(previous, incoming) : null;
      });
    } catch (error) {
      if (!signal?.aborted && request === jobsRequest.current) setJobErrors(previous => ({ ...previous, [listKey]: error instanceof TypeError ? 'Couldn’t connect. Reconnect and refresh your jobs.' : error instanceof Error ? error.message : 'Couldn’t update jobs. Please try again.' }));
      throw error;
    }
  }, [jobTab, user?.id, requestedHistoryDate, requestedHistoryStatus, listKey]);

  useVisiblePoll(user ? `${user.id}:stats:${dashboardSelected}` : "", loadStats, 10000);

  useEffect(() => {
    if (tab !== "history") return;
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) void loadJobs(controller.signal).catch(() => {}); });
    return () => controller.abort();
  }, [loadJobs, tab]);

  // Pause hidden/offline pages, prevent overlaps, and back off after failures.
  const boardConnection = useVisiblePoll(jobTab && jobTab !== "history" && user ? `${user.id}:${jobTab}` : "", async signal => {
    await loadJobs(signal);
  }, 3000);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/rider/profile", { signal: controller.signal, cache: "no-store" }).then(response => response.ok ? response.json() : null).then(data => { if (data && !controller.signal.aborted) setProfile(data.profile); }).catch(() => {});
    return () => controller.abort();
  }, [user?.id, stats?.rating, stats?.completedJobs]);

  async function toggleOnline(next: boolean, location?: RiderFix, inlineFeedback = false) {
    if (next && feePause) {
      navigation.navigate("earnings");
      if (inlineFeedback) throw new Error("Pay your overdue booking fees to go online.");
      return;
    }
    if (next && stats?.cancellation?.pausedUntil) {
      const message = stats.cancellation.message;
      if (inlineFeedback) throw new Error(message);
      toast({ title: 'New offers temporarily paused', description: message }); return;
    }
    if (statusLock.current || statusPending || !stats || (next && statsError) || !connected) {
      if (location || inlineFeedback) throw new Error('Couldn’t update availability. Check your connection and retry.');
      return;
    }
    if (next && !location) { setOnlineSetupOpen(true); return; }
    statusLock.current = true; setStatusPending(true);
    try {
      const res = await fetch("/api/rider/status", { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(15000), body: JSON.stringify({ online: next, ...(next ? { location, notificationPermission: Notification.permission } : {}) }) });
      const data = await res.json().catch(() => null);
      if (!res.ok || typeof data?.isOnline !== 'boolean') throw new Error(data?.error || "Couldn’t confirm your availability. Refresh to check your status before retrying.");
      if (qaId) setTestPin(data.isOnline && location?.simulatedFor === qaId ? location : null);
      statsRequest.current++; if (data.isOnline && location && user) rememberRiderLocation(user.id, location);
      setStats(previous => previous ? { ...previous, isOnline: data.isOnline, matchingReady: data.isOnline } : previous);
      void refreshUser().catch(() => {});
      toast({ title: data.isOnline ? "You're online" : "You're offline", description: data.isOnline ? "Nearby offers appear in Job requests." : "Go online again when you're ready for jobs." });
      if (data.isOnline) void loadJobs().catch(() => {});
    } catch (error) {
      const message = error instanceof Error && error.name !== 'TimeoutError' ? error.message : 'Couldn’t confirm your availability. Refresh to check your status before retrying.';
      if (next || inlineFeedback) throw new Error(message);
      toast({ title: "Availability not confirmed", description: message, variant: "destructive" });
    }
    finally { statusLock.current = false; setStatusPending(false); }
  }
  async function refreshBoard() {
    if (refreshing) return;
    setRefreshing(true);
    try { await Promise.all([loadJobs(), loadStats()]); } catch { /* Existing board retry message handles failed refreshes. */ }
    finally { setRefreshing(false); }
  }

  async function accept(job: Job, onPhase?: (phase: AcceptancePhase) => void) {
    if (!user) throw new Error('Please sign in again.');
    const data = { booking: await acceptRiderBooking(job.id, user.id, onPhase, job.status === 'MATCHED') };
    jobsRequest.current++;
    toast({ title: "Job accepted", description: job.refCode });
    setJobLists(previous => ({ ...previous,
      available: previous.available?.filter(item => item.id !== job.id),
      active: [data.booking, ...(previous.active ?? []).filter(item => item.id !== job.id)],
    }));
    knownJobs.current.set(job.id, data.booking);
    setActiveJob(data.booking);
    navigation.navigate("active", job.id, true);
    void loadStats();
  }

  // Clicking the logo always brings you back to the main dashboard view.
  function goHome() {
    navigation.navigate("dashboard");
  }

  async function openNotification(item: Pick<RiderAlert, 'bookingId' | 'kind'>, restoring = false, beforeOpen?: () => void) {
    if (!restoring && !canLeaveJob()) throw new Error('Your current job is still open.');
    const request = ++navigationRequest.current;
    if (item.kind === 'reward-payout') {
      beforeOpen?.();
      navigation.navigate('earnings');
      return;
    }
    const response = await fetch('/api/bookings/' + encodeURIComponent(item.bookingId), { cache: 'no-store' });
    let booking: Job | undefined;
    if (response.ok) booking = (await response.json()).booking;
    else if (response.status === 403) {
      const feed = await fetch('/api/rider/available?includeMatched=true', { cache: 'no-store' });
      if (feed.ok) { const data = await feed.json(); booking = (data.jobs ?? []).find(job => job.id === item.bookingId); }
    }
    if (!booking) throw new Error('This request is no longer available. Refresh jobs for current requests.');
    if (request !== navigationRequest.current) return;
    knownJobs.current.set(booking.id, booking);
    if (restoring) { setActiveJob(booking); return; }
    beforeOpen?.();
    openJob(booking);
  }
  const notificationOpen = useRef(openNotification);
  useEffect(() => { notificationOpen.current = openNotification; });
  useEffect(() => {
    const open = (id: unknown) => {
      if (typeof id === 'string' && id.length <= 100) void notificationOpen.current({ bookingId: id }).catch(error => toast({ title: 'Booking unavailable', description: error instanceof Error ? error.message : 'Refresh jobs for current requests.' }));
    };
    const message = (event: MessageEvent) => {
      if (event.data?.type === 'RIDER_NOTIFICATION') open(event.data.bookingId);
      if (event.data?.type === 'RIDER_OFFER_EXPIRED') toast({ title: 'Offer expired', description: 'Open Job requests to see current offers.' });
    };
    navigator.serviceWorker?.addEventListener('message', message);
    return () => navigator.serviceWorker?.removeEventListener('message', message);
  }, [user?.id, toast]);
  const reconnecting = boardConnection.status === 'reconnecting' || alerts.connection.status === 'reconnecting';
  const boardIssue = !connected ? 'No internet connection. Job statuses may be out of date. Reconnect before updating a booking.' : jobErrors[listKey] || statsError || (reconnecting ? 'Reconnecting to Fetch-It… Existing job details remain visible while we check for updates.' : '');
  const matchedOffers = tab === 'available' ? jobs.filter(job => job.status === 'MATCHED') : [];
  const openRequests = tab === 'available' ? jobs.filter(job => job.status === 'PENDING' && !isUpcomingJob(job)) : [];
  const visibleHistory = tab === 'history' ? filterHistoryJobs(jobs, historyQuery, historyFilter) : [];
  const historyGroups = groupHistory(visibleHistory);
  const recent = stats?.dashboard?.recent;
  const vehicleText = stats?.vehicleClass ? VEHICLES[stats.vehicleClass as keyof typeof VEHICLES]?.label ?? stats.vehicleClass : 'Your rider workspace';
  function canLeaveJob() {
    if (detailDirty.current && !window.confirm('Leave this job? Your pickup code or proof details that have not finished saving will be lost. Your booking is kept.')) return false;
    detailDirty.current = false; return true;
  }
  const navigation = useRiderNavigation(user?.id ?? '', state => {
    navigationRequest.current++; setTab(state.tab); restoreScroll.current = state.scrollY;
    if (!state.jobId) { setActiveJob(null); return; }
    const cached = knownJobs.current.get(state.jobId) ?? Object.values(jobLists).flat().find(job => job?.id === state.jobId);
    if (cached) setActiveJob(cached);
    void notificationOpen.current({ bookingId: state.jobId }, true).catch(error => {
      toast({ title: 'Booking unavailable', description: error.message }); navigation.close();
    });
  }, canLeaveJob);
  useEffect(() => {
    if (activeJob) return;
    if (((tab === 'history' || tab === 'active' || tab === 'available') && loading) || restoreScroll.current === null) return;
    const top = restoreScroll.current; restoreScroll.current = null;
    const frame = requestAnimationFrame(() => window.scrollTo({ top, behavior: 'instant' }));
    return () => cancelAnimationFrame(frame);
  }, [activeJob, loading, tab]);
  function openJob(job: Job) {
    lastJobTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    knownJobs.current.set(job.id, job);
    navigation.navigate(isHistoryJob(job) ? 'history' : ['PENDING', 'MATCHED'].includes(job.status) ? 'available' : 'active', job.id);
  }
  function closeJob() { navigation.close(); }
  const deviceNotificationsReady = alerts.browserEnabled && typeof Notification !== 'undefined' && Notification.permission === 'granted';
  const matchingReady = stats?.matchingReady === true && deviceNotificationsReady && connected && !statsError;
  const cancellationPaused = !!stats?.cancellation?.pausedUntil;
  const reviewingRequest = activeJob?.status === 'PENDING' || activeJob?.status === 'MATCHED';
  const paused = !!feePause || cancellationPaused || !!stats?.isOnline && !matchingReady && !stats.activeJobs && !stats.offeredJobs;
  const pauseReason = feePause ? "Pay your overdue booking fees to go online." : cancellationPaused ? stats!.cancellation!.message : !connected ? 'Reconnect to receive new offers.' : statsError || (!alerts.settingsLoading && !deviceNotificationsReady ? 'Enable notifications on this device to receive new offers.' : stats?.matchingPauseReason) || 'Refresh your location to receive new offers.';
  useEffect(() => {
    if (!stats || statsError || !connected || alerts.settingsLoading) return;
    const url = new URL(window.location.href);
    const source = url.searchParams.get('source');
    if (source !== 'pwa-shortcut-online' && source !== 'pwa-shortcut-jobs') return;
    url.searchParams.delete('source');
    window.history.replaceState(window.history.state, '', url);
    if (source !== 'pwa-shortcut-online') return;
    if (feePause) {
      toast({ title: "Offers paused", description: pauseReason });
    } else if (cancellationPaused) {
      toast({ title: 'New offers temporarily paused', description: pauseReason });
    } else if (!stats.isOnline || paused) {
      queueMicrotask(() => setOnlineSetupOpen(true));
    }
  }, [stats, statsError, connected, feePause, cancellationPaused, paused, pauseReason, alerts.settingsLoading, toast]);
  return <div className="rd">
    {feePause && createPortal(<div className="rd-fee-pause-frame" aria-hidden="true"/>, document.body)}
    <header className="rd-header"><div className="rd-header-inner">
      <button type="button" onClick={goHome} className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Go to dashboard"><FetchItLogo/></button>
      <div className="rd-account">
        {feePause ? <span className="rd-fee-pause-status">Offers paused</span> : <OnlineToggle pending={statusPending} matchingReady={matchingReady} activeJobs={stats?.activeJobs ?? 0} offeredJobs={stats?.offeredJobs ?? 0} onResume={()=>{if(cancellationPaused)toast({title:'New offers temporarily paused',description:pauseReason});else setOnlineSetupOpen(true);}} isOnline={stats ? stats.isOnline : null} disabled={!connected || (!!statsError && !stats?.isOnline)} onToggle={v=>void toggleOnline(v)}/>}
        <RiderNotifications alerts={alerts} onOpen={(item, beforeOpen) => openNotification(item, false, beforeOpen)}/>
        <ProfileMenu name={user?.name} email={user?.email} roleLabel="Rider" onViewProfile={()=>setProfileOpen(true)} onLogout={()=>void logout()}/>
      </div>
    </div></header>
    <main className="rd-main rd-four-main">
      {qaId && <div className="rd-notice flex flex-wrap items-center justify-between gap-2">
        <span>{testPin?.simulatedFor === qaId ? 'Test pin · ' + testPin.lat.toFixed(6) + ', ' + testPin.lng.toFixed(6) : 'Test account · Only test bookings'}</span>
        <Button size="sm" variant="outline" disabled={!stats || statusPending || !!feePause || !connected} onClick={() => setOnlineSetupOpen(true)}>Test location</Button>
      </div>}
      <header className="rd-board-heading">
        <div>
          <h1 ref={workspaceHeading} tabIndex={-1}>{tab === 'active' ? 'Active jobs' : dock.find(item => item.tab === tab)?.label}</h1>
          <p>{tab === 'dashboard' ? [user?.name, stats?.vehicleClass && vehicleText].filter(Boolean).join(' · ')
            : tab === 'history' ? 'Completed and cancelled jobs'
            : tab === 'earnings' ? 'Confirmed cash jobs · All time'
            : tab === 'available' ? 'Eligible rides and deliveries' : vehicleText}</p>
        </div>
        {tab === 'dashboard' ? <time className="rd-dashboard-date">{dayLabel.format(new Date())}</time>
          : tab !== 'earnings' && <Button variant="outline" size="sm" disabled={refreshing || !connected} onClick={() => void refreshBoard()} aria-label="Refresh jobs"><RefreshCw size={18} className={refreshing ? 'animate-spin' : ''}/><span>Refresh</span></Button>}
      </header>
      {boardIssue && tab !== 'earnings' && <div className="rd-notice" role="status"><p>{boardIssue}</p><Button variant="outline" disabled={!connected || refreshing} onClick={() => void refreshBoard()}>Retry connection</Button></div>}
      {user && <div hidden={tab !== 'available' && tab !== 'active'}><BrowserLocation pin={qaId && testPin?.simulatedFor === qaId ? testPin : null} key={user.id} userId={user.id} needed={!!stats?.isOnline || !!stats?.trackingRequired} availabilityKnown={!!stats}/></div>}
      <div key={tab} className="rd-page-panel">
        {feePause && (tab === "dashboard" || tab === "available" || tab === "earnings") && <div className="rd-fee-pause-notice" role="status">
          <div><strong>{pesos.format(feePause.overdueCents / 100)} in overdue {feePause.mode === "test" ? "test fees" : "booking fees"}</strong>
            <p>Pay the overdue balance to go online. You can still finish active jobs.</p></div>
          {tab !== "earnings" && <Button variant="outline" onClick={() => navigation.navigate("earnings")}>View booking fees</Button>}
        </div>}
        {tab === 'dashboard' && <>
          {(!feePause || !!stats?.activeJobs || jobs.length > 0) && <section className="rd-drive-card rd-drive-status-card" aria-label="Next action" data-service={jobs.length === 1 ? jobs[0].type : undefined}>
            <div>
              <h2>{jobs.length || stats?.activeJobs ? 'Active jobs' : stats?.offeredJobs ? 'Matched offer' : paused ? 'Offers paused' : statusPending || !stats ? 'Checking availability…' : stats.isOnline ? 'Online' : 'Offline'}</h2>
              {jobs.length === 1 && <RiderServiceBadge type={jobs[0].type}/>}
              {jobs[0] ? <p>{nextJobStop(jobs[0]).label} · {compactAddress(nextJobStop(jobs[0]).address)}</p> : paused && !feePause && <p>{pauseReason}</p>}
              {jobs[0] || stats?.activeJobs ? <Button className="rd-service-action" onClick={() => jobs.length === 1 ? openJob(jobs[0]) : navigation.navigate('active')}>Resume job <ArrowRight size={17}/></Button>
                : paused && !cancellationPaused ? <Button onClick={() => setOnlineSetupOpen(true)}>Resume receiving jobs</Button>
                : stats?.isOnline || cancellationPaused ? <Button onClick={() => navigation.navigate('available')}>{stats?.offeredJobs ? 'See matched offer' : 'View job requests'} <ArrowRight size={17}/></Button>
                : <Button disabled={!stats || !!statsError || !connected} onClick={() => void toggleOnline(true)}>Go online <ArrowRight size={17}/></Button>}
            </div>
            <Navigation className="rd-drive-icon" size={28} aria-hidden="true"/>
          </section>}
          <div className="rd-dashboard-overview">
            <section aria-labelledby="rider-today-heading">
              <div className="rd-section-title"><h2 id="rider-today-heading">Today</h2><span>PH time</span></div>
              <dl className="rd-today-panel">
                <div><dt>Completed jobs</dt><dd>{stats?.dashboard?.completed ?? '—'}</dd></div>
                <div><dt>Cash earnings</dt><dd>{stats?.dashboard ? pesos.format(stats.dashboard.cashEarned) : '—'}</dd></div>
              </dl>
            </section>
            {!!stats?.dashboard?.weeklyEarnings?.length && !stats.activeJobs && !jobs.length && <WeeklyEarnings days={stats.dashboard.weeklyEarnings}/>}
            <section aria-labelledby="rider-recent-heading">
              <div className="rd-section-title"><h2 id="rider-recent-heading">Recent job</h2><Button variant="ghost" onClick={() => navigation.navigate('history')}>View history <ArrowRight size={16}/></Button></div>
              {recent ? <button type="button" className="rd-recent-job" data-service={recent.type} data-outcome={recent.status} onClick={() => {
                void openNotification({ bookingId: recent.id }).catch(() => toast({ title: 'Couldn’t open this booking', description: 'Open History to try again.' }));
              }}>
                <span><strong>{compactAddress(recent.dropoffLabel)}</strong><span className="rd-service-list"><RiderServiceBadge type={recent.type}/><small>{recent.refCode}</small></span></span>
                <StatusBadge status={recent.status} type={recent.type === 'RIDE' ? 'RIDE' : 'DELIVERY'}/>
              </button>
                : <p className="rd-preview-empty">{stats?.dashboard ? 'Completed and cancelled jobs appear here.' : 'Checking recent jobs…'}</p>}
            </section>
          </div>
          <StatCard icon={<Star size={20}/>} label="Customer rating" value={profile?.ratingCount ? (profile.rating ?? 0).toFixed(1) : 'No ratings yet'} loading={!profile} onClick={() => setProfileOpen(true)}/>
        </>}
        {tab === 'available' && <>
          {feePause ? (!!stats?.activeJobs && <button className="rd-resume" onClick={() => navigation.navigate('active')}><Navigation size={20} aria-hidden="true"/><span><strong>Continue active jobs</strong><small>{stats.activeJobs} in progress</small></span><ArrowRight size={18} aria-hidden="true"/></button>)
            : cancellationPaused ? <CancellationNotice summary={stats!.cancellation!}/>
            : <>
              {stats?.cancellation && <CancellationNotice compact summary={stats.cancellation}/>}
              {paused && (loading || jobs.length > 0) && <div className="rd-notice" role="status"><p>{pauseReason}</p><Button variant="outline" onClick={() => setOnlineSetupOpen(true)}>Resume receiving jobs</Button></div>}
              {!!stats?.activeJobs && <button className="rd-resume" onClick={() => navigation.navigate('active')}><Navigation size={20} aria-hidden="true"/><span><strong>Continue active jobs</strong><small>{stats.activeJobs} in progress</small></span><ArrowRight size={18} aria-hidden="true"/></button>}
              {loading ? <Skeleton className="h-32 rounded-2xl"/> : matchedOffers.length > 0 ? (
                <section className="rd-offers" aria-labelledby="rider-offers-heading">
                  <div className="rd-section-title"><h2 id="rider-offers-heading">Matched offers</h2>{matchedOffers.length > 0 && <span className="rd-offer-count">{matchedOffers.length}</span>}</div>
                  <div className="rd-jobs-grid">{matchedOffers.map(job => <JobCard key={job.id} job={job} isAvailable onOpen={() => openJob(job)}/>)}</div>
                </section>
              ) : openRequests.length > 0 && !paused && !stats?.offeredJobs && !stats?.activeJobs ? (
                <section aria-labelledby="rider-open-requests">
                  <div className="rd-section-title"><h2 id="rider-open-requests">Open requests</h2></div>
                  <div className="rd-jobs-grid">{openRequests.map(job => <JobCard key={job.id} job={job} isAvailable onOpen={() => openJob(job)}/>)}</div>
                </section>
              ) : !jobErrors[listKey] && !stats?.activeJobs && <EmptyJobs tab="available" connected={connected} isOnline={stats?.isOnline ?? null} paused={paused} pauseReason={pauseReason} onFindJobs={() => navigation.navigate('available')} onActiveJobs={() => navigation.navigate('active')} onGoOnline={() => void toggleOnline(true)} onResume={() => setOnlineSetupOpen(true)}/>}
            </>}
        </>}
        {tab === 'history' && <>
          <HistoryFilters query={historyQuery} filters={{status:historyFilter,date:historyDate}} onQuery={setHistoryQuery} onApply={applyHistoryFilters}/>
          {loading ? <Skeleton className="h-32 rounded-2xl"/> : jobLists[listKey] && <>
            {visibleHistory.length > 0 ? <div className="rd-history-groups" aria-label="Booking history">{Array.from(historyGroups, ([date, entries]) =>
              <section key={date} aria-label={date}><h2>{date}</h2><div className="rd-history-list">{entries.map(job => <JobHistoryRow key={job.id} job={job} onOpen={() => openJob(job)}/>)}</div></section>
            )}</div> : historyDate || historyQuery || historyFilter !== 'ALL'
              ? <div className="rd-notice"><p>No bookings match your search or filters.</p><Button variant="outline" className="min-h-12" onClick={clearHistoryFilters}>Clear filters</Button></div>
              : <EmptyJobs tab="history" connected={connected} isOnline={stats?.isOnline ?? null} onFindJobs={() => navigation.navigate('available')} onActiveJobs={() => navigation.navigate('active')} onGoOnline={() => void toggleOnline(true)} onResume={() => setOnlineSetupOpen(true)}/>}
            {jobs.length === 100 && <p className="rd-help">{historyDate ? 'Showing up to 100 bookings matching this date.' : 'Searching your 100 most recent bookings.'}</p>}
          </>}
        </>}
        {tab === 'active' && (loading ? <Skeleton className="h-32 rounded-2xl"/> : jobs.length
          ? <div className="rd-jobs-grid">{jobs.map(job => <JobCard key={job.id} job={job} isAvailable={false} onOpen={() => openJob(job)}/>)}</div>
          : !jobErrors[listKey] && <EmptyJobs tab="active" connected={connected} isOnline={stats?.isOnline ?? null} onFindJobs={() => navigation.navigate('available')} onActiveJobs={() => navigation.navigate('active')} onGoOnline={() => void toggleOnline(true)} onResume={() => setOnlineSetupOpen(true)}/>)}
        {tab === 'earnings' && user && <div className="rd-earnings-view">
          <RiderCashActivity key={user.id} riderId={user.id} onPaymentUpdate={() => void loadStats()}/>
          {!!stats && (stats.demoEarnings > 0 || stats.demoAwaitingPayout > 0 || stats.demoPaidOut > 0) && <details className="rd-online-earnings"><summary>Online test transactions</summary><p>Earned {pesos.format(stats.demoEarnings)} · Awaiting review {pesos.format(stats.demoAwaitingPayout)} · Payouts {pesos.format(stats.demoPaidOut)}</p></details>}
        </div>}
        {tab !== 'earnings' && jobsCheckedAt && (!connected || reconnecting || jobErrors[listKey]) && <p className="rd-sync">Last checked {new Date(jobsCheckedAt).toLocaleTimeString('en-PH',{timeZone:'Asia/Manila',hour:'numeric',minute:'2-digit'})} · PH time</p>}
      </div>
    </main>
    <nav className="rd-dock" aria-label="Rider navigation">
      <div className="rd-dock-inner" data-index={tab === 'active' ? 0 : dock.findIndex(item => item.tab === tab)}>
        {dock.map(({ tab: destination, label, Icon }) => <button key={destination} type="button" aria-current={tab === destination || (tab === 'active' && destination === 'dashboard') ? 'page' : undefined} onClick={() => navigation.navigate(destination)}>
          <span className="rd-dock-icon"><Icon size={21} aria-hidden="true"/>{destination === 'available' && !!stats?.offeredJobs && <><i aria-hidden="true"/><span className="sr-only">New offer</span></>}</span>
          <span>{label}</span>
        </button>)}
      </div>
    </nav>
    {onlineSetupOpen && !feePause && <GoOnlineDialog qaId={qaId} initialPin={qaId && testPin?.simulatedFor === qaId ? testPin : null} open onOpenChange={setOnlineSetupOpen} isOnline={!!stats?.isOnline} onGoOffline={()=>toggleOnline(false, undefined, true)} notificationsReady={deviceNotificationsReady} enableNotifications={alerts.enableBrowser} onReady={async fix=>{await toggleOnline(true,fix);void loadStats();}}/>}
    <RiderAccountProfile showReviews open={profileOpen} onOpenChange={setProfileOpen}/>
    <Dialog open={!!activeJob} onOpenChange={open=>{if(!open)closeJob();}}><DialogContent fullScreenOnMobile className={cn("rd-job-screen", reviewingRequest && "rd-offer-sheet")} data-service={activeJob?.type} showCloseButton={false} onCloseAutoFocus={event=>{event.preventDefault();(lastJobTrigger.current?.isConnected?lastJobTrigger.current:workspaceHeading.current)?.focus({preventScroll:true});}}>
      {reviewingRequest && <OfferSheetHandle onDismiss={closeJob}/>}
      {activeJob && <><div className="rd-job-screen-heading"><Button variant="ghost" onClick={closeJob} aria-label="Back to jobs"><ArrowLeft size={20}/><span>Back</span></Button><DialogHeader><DialogTitle>{isHistoryJob(activeJob)?'Booking summary': ['PENDING','MATCHED'].includes(activeJob.status)?'Review request':'Current job'} <span className="rd-job-reference">· {activeJob.refCode}</span></DialogTitle><DialogDescription className="rd-job-heading-meta"><RiderServiceBadge type={activeJob.type}/><span role="status">{activeJobStatusLabel(activeJob.status, activeJob.type === 'RIDE', pickupStage, riderAtDropoff || !!activeJob.customerDropoffConfirmedAt)}</span></DialogDescription></DialogHeader></div>
        {isHistoryJob(activeJob)?<JobHistorySummary key={activeJob.id} job={activeJob} offline={!connected} onBack={closeJob} onEarnings={()=>navigation.navigate('earnings',null,true)}/>:['PENDING','MATCHED'].includes(activeJob.status)?<JobPreview key={activeJob.id} job={activeJob} acceptanceBlock={feePause ? pauseReason : !connected ? "Reconnect to accept this request." : boardConnection.status !== "connected" ? "Checking current job availability. Wait for the connection to recover." : !stats || statsError ? "Check your availability before accepting." : activeJob.status === "PENDING" && (stats.offeredJobs??0)>0 ? "Accept or decline your exclusive offer before choosing another request." : activeJob.status === "PENDING" && stats.activeJobs > 0 ? "Finish your active booking before accepting another request." : undefined} onAccept={onPhase=>accept(activeJob,onPhase)} onReleased={()=>{navigation.navigate(tab,null,true);void refreshBoard();}}/>
          : <ActiveJobFlow key={activeJob.id} job={activeJob} pickupStage={pickupStage} onPickupStageChange={onPickupStageChange} riderAtDropoff={riderAtDropoff} onDropoffArrival={markRiderAtDropoff} connected={connected} connectionReady={connected && boardConnection.status === "connected"} onDraftChange={dirty=>{detailDirty.current=dirty;}} onUpdated={updated=>{setActiveJob(previous=>previous?mergeRiderJob(previous,{...previous,...updated}):previous);void loadJobs().catch(()=>{});void loadStats();}} onClose={closeJob}/>}</>}
    </DialogContent></Dialog>
  </div>;
}

function OfferSheetHandle({ onDismiss }: { onDismiss: () => void }) {
  const start = useRef<{ pointer: number; y: number } | null>(null);
  function clear(handle: HTMLElement) {
    start.current = null;
    const sheet = handle.closest<HTMLElement>('.rd-offer-sheet');
    sheet?.style.removeProperty('--rd-drag-offset');
    sheet?.removeAttribute('data-dragging');
  }
  return <div className="rd-offer-grab" aria-hidden="true"
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      start.current = { pointer: event.pointerId, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.closest('.rd-offer-sheet')?.setAttribute('data-dragging', '');
    }}
    onPointerMove={event => {
      if (start.current?.pointer !== event.pointerId) return;
      const offset = Math.max(0, event.clientY - start.current.y);
      event.currentTarget.closest<HTMLElement>('.rd-offer-sheet')?.style.setProperty('--rd-drag-offset', offset + 'px');
    }}
    onPointerUp={event => {
      if (start.current?.pointer !== event.pointerId) return;
      const dismiss = event.clientY - start.current.y >= 96;
      clear(event.currentTarget);
      if (dismiss) onDismiss();
    }}
    onLostPointerCapture={event => clear(event.currentTarget)}/>;
}

function groupHistory(jobs: Job[]) {
  const groups = new Map<string, Job[]>();
  const rows = jobs.map(job => ({ job, time: new Date(historyJobTime(job).value) }));
  rows.sort((a, b) => b.time.getTime() - a.time.getTime());
  for (const { job, time } of rows) {
    const date = Number.isFinite(time.getTime()) ? historyDayLabel.format(time) : 'Date unavailable';
    const group = groups.get(date);
    if (group) group.push(job);
    else groups.set(date, [job]);
  }
  return groups;
}

function StatCard({
  icon,
  label,
  value,
  loading, onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  loading?: boolean; onClick?: () => void;
}) {
  const content = loading ? <Skeleton className="h-12 w-full"/> : <><div className="rd-stat-icon" aria-hidden="true">{icon}</div><div className="rd-stat-copy"><p>{label}</p><strong>{value}</strong></div></>;
  return onClick ? <button type="button" className="rd-stat min-h-12 text-left focus-visible:outline-2 focus-visible:outline-ring" onClick={onClick} aria-label="View your customer ratings and reviews">{content}</button> : <article className="rd-stat">{content}</article>;
}

function OnlineToggle({
  pending,
  isOnline,
  matchingReady, activeJobs, offeredJobs, onResume,
  disabled = false,
  onToggle,
}: {
  pending: boolean;
  isOnline: boolean | null;
  matchingReady: boolean; activeJobs: number; offeredJobs: number; onResume: () => void;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
}) {
  return (
    <Button
      variant={isOnline ? "default" : "outline"}
      size="sm"
      onClick={() => isOnline && !matchingReady && !activeJobs && !offeredJobs ? onResume() : onToggle(!isOnline)}
      disabled={pending || disabled || isOnline === null}
      aria-label={availabilityLabel(isOnline, pending, matchingReady, activeJobs, offeredJobs) + (isOnline ? !matchingReady && !activeJobs && !offeredJobs ? '. Resume receiving jobs' : '. Go offline' : '. Go online')}
      className={cn("rd-online-toggle", isOnline && matchingReady && "is-online", isOnline && !matchingReady && !activeJobs && !offeredJobs && "is-paused")}
    >
      <PowerCircle className={cn("h-4 w-4", isOnline && matchingReady ? "text-emerald-500" : "text-current")} />
      {isOnline === null ? 'Checking…' : availabilityLabel(isOnline, pending, matchingReady, activeJobs, offeredJobs)}
    </Button>
  );
}

function EmptyJobs({
  tab,
  isOnline,
  paused = false, activeJobs = 0, pauseReason, onResume,
  onGoOnline, connected, onFindJobs, onActiveJobs,
}: {
  tab: "available" | "active" | "history";
  isOnline: boolean | null;
  connected: boolean; onFindJobs: () => void; onActiveJobs: () => void;
  onGoOnline: () => void;
  paused?: boolean; activeJobs?: number; pauseReason?: string; onResume: () => void;
}) {
  if (!connected) return <Card className="rd-empty"><CardContent className="py-8 text-center"><h3 className="font-semibold text-lg">Connect to check your jobs</h3></CardContent></Card>;
  if (tab === "history") {
    return (
      <Card className="rd-empty border-2 border-dashed bg-card">
        <CardContent className="py-8 text-center">
          <div className="mx-auto h-14 w-14 rounded-full bg-muted grid place-items-center mb-4">
            <Clock className="h-7 w-7 text-muted-foreground" />
          </div>
          <h3 className="font-semibold text-lg">No booking history yet</h3>
          <Button className="mt-5" onClick={onFindJobs}>Find available jobs</Button>
        </CardContent>
      </Card>
    );
  }
  return (
    <Card className="rd-empty border-2 border-dashed bg-card">
      <CardContent className="py-8 text-center">
        <div className="mx-auto h-14 w-14 rounded-full bg-primary/10 grid place-items-center mb-4">
          <Package className="h-7 w-7 text-primary" />
        </div>
        <h3 className="font-semibold text-lg">
          {tab === "available" ? isOnline===null?'Checking your workspace…':activeJobs>0?'You’re on a job':paused?'Receiving jobs is paused':isOnline?'Waiting for a match':'Go online when you’re ready' : "No active jobs"}
        </h3>
        {tab === 'available' && paused && pauseReason && <p className="text-muted-foreground mt-1">{pauseReason}</p>}
        {tab === "active" && <Button className="mt-5" onClick={onFindJobs}>Find available jobs</Button>}
        {tab === "available" && activeJobs > 0 && <Button className="mt-5" onClick={onActiveJobs}>Continue active job</Button>}
        {tab === "available" && paused && <Button className="mt-5" onClick={onResume}>Resume receiving jobs</Button>}
        {tab === "available" && !paused && isOnline === false && activeJobs === 0 && (
          <Button className="mt-5" onClick={onGoOnline}>
            <PowerCircle className="h-4 w-4" /> Go online
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

// Copy-pasteable handoff to the (separate, not-yet-built) native tracking
// app — the PWA can't run GPS in the background, so the rider pastes this
// ticket into the native app once, which then reports live location back
// via the bookingId embedded inside.
function TrackingTicketCard({ job }: { job: Job }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  async function copyTicket() {
    if (!job.ticket) return;
    try {
      await navigator.clipboard.writeText(job.ticket);
      setCopied(true);
      toast({ title: "Ticket copied", description: `${job.ticketId} · paste it into the tracking app` });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: "Couldn't copy", description: "Copy it manually instead.", variant: "destructive" });
    }
  }

  return (
    <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Smartphone className="h-4 w-4 text-primary" />
          Optional tracking ticket
        </div>
        <span className="font-mono text-sm font-semibold text-primary">{job.ticketId}</span>
      </div>
      <p className="text-xs text-muted-foreground">
        Use Share location on your dashboard for browser GPS. This ticket is only needed
        if you use a compatible native tracking app.
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="w-full"
        onClick={copyTicket}
        disabled={!job.ticket}
      >
        {copied ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? "Copied" : "Copy ticket"}
      </Button>
    </div>
  );
}

function compactAddress(value: string) { return value.split(',').map(part=>part.trim()).filter(part=>part&&!/^(Philippines|Pangasinan|\d{4})$/i.test(part)).join(', '); }
function JobCard({ job, isAvailable, onOpen }: { job: Job; isAvailable: boolean; onOpen: () => void }) {
  const timing=jobTiming(job), stop=nextJobStop(job);
  const fare = riderShare(job);
  const cash = job.paymentMethod === 'CASH';
  const cashDue = cashDueForBooking(job.totalFare, job.rewardDiscount);
  const separateCash = cash && (cashDue === 0 || Math.round(cashDue * 100) !== Math.round(fare * 100));
  return <Card className="rd-job-card" data-service={job.type}>
    <CardHeader><div className="rd-card-meta"><RiderServiceBadge type={job.type}/>
      {job.status==='MATCHED' && <OfferCountdown expiresAt={job.assignmentExpiresAt}/>}
      {!isAvailable && <StatusBadge status={job.status} type={job.type==='RIDE'?'RIDE':'DELIVERY'} label={job.type==='RIDE' && job.status==='PICKED_UP' ? 'Pickup code verified' : undefined}/>}
    </div></CardHeader>
    <CardContent>
      {isAvailable && <div className="rd-card-facts rd-card-fare"><strong>₱{fare.toFixed(2)}<small>{cash && !separateCash ? 'You earn · collect in cash' : 'You earn'}</small></strong>{separateCash && <span className="rd-collect-total">{cashDue === 0 ? 'No cash to collect' : `Cash to collect ₱${cashDue.toFixed(2)}`}</span>}<span>{job.distanceKm} km trip</span></div>}
      <dl className="rd-itinerary rd-card-route">
        {isAvailable ? <><div><dt>Pickup</dt><dd>{compactAddress(job.pickupLabel)}</dd></div><div><dt>Drop-off</dt><dd>{compactAddress(job.dropoffLabel)}</dd></div></> :
          <div><dt>Next stop · {stop.label}</dt><dd>{compactAddress(stop.address)}</dd></div>}
      </dl>
      {isAvailable && timing.kind !== 'now' && <p className={'rd-timing is-'+timing.kind}><Clock size={15} aria-hidden="true"/>{timing.label}</p>}
      <Button className="rd-service-action w-full" onClick={onOpen}>{isAvailable?'Review request':'Continue job'}</Button>
    </CardContent>
  </Card>;
}

function Stat({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon?: React.ReactNode;
}) {
  return (
    <div className="space-y-0.5 min-w-0 break-words">
      <div className="text-xs text-muted-foreground flex items-center gap-1">{icon} {label}</div>
      <div className="font-medium text-sm">{value}</div>
    </div>
  );
}

// ------------------------------ Active job flow ------------------------------
const STATUS_STEPS: BookingStatus[] = ["ACCEPTED", "PICKED_UP", "IN_TRANSIT", "DELIVERED"];
const NEXT_STATUS: Record<BookingStatus, BookingStatus | null> = {
  PENDING: null,
  MATCHED: "ACCEPTED",
  ACCEPTED: "PICKED_UP",
  PICKED_UP: "IN_TRANSIT",
  IN_TRANSIT: "DELIVERED",
  DELIVERED: null,
  CANCELLED: null,
};

function activeJobStatusLabel(status: BookingStatus, isRide: boolean, pickupStage?: SavedPickupProgress['stage'] | null, atDropoff = false) {
  if (status === 'PENDING' || status === 'MATCHED') return 'Offer for you';
  if (isRide && status === 'ACCEPTED' && pickupStage === 'ARRIVED') return 'Arrived at pickup';
  if (isRide && status === 'ACCEPTED' && pickupStage === 'HEADING') return 'Heading to pickup';
  if (isRide && status === 'PICKED_UP') return 'Pickup code verified';
  if (isRide && status === 'IN_TRANSIT' && atDropoff) return 'Arrived at drop-off';
  return statusLabel(status, isRide ? 'RIDE' : 'DELIVERY');
}

function ActiveJobFlow({
  job,
  pickupStage,
  onPickupStageChange,
  riderAtDropoff,
  onDropoffArrival,
  connected,
  connectionReady,
  onUpdated,
  onClose,
  onDraftChange,
}: {
  job: Job;
  pickupStage?: SavedPickupProgress['stage'] | null;
  onPickupStageChange: (stage: SavedPickupProgress['stage'] | null) => void;
  riderAtDropoff?: boolean;
  onDropoffArrival: () => void;
  connected: boolean;
  connectionReady: boolean;
  onUpdated: (u: Partial<Job>) => void;
  onClose: () => void;
  onDraftChange: (dirty: boolean) => void;
}) {
  const { toast } = useToast();
  const ownerId = useAppStore(state => state.user?.id ?? "");
  const status = job.status;
  const recovery = useBookingRecovery(job.id, onUpdated, connectionReady);
  const ready = recovery.ready;
  const [updating, setUpdating] = useState(false);
  const advancePending = useRef(false);
  const [showProof, setShowProof] = useState(false);
  const [actionPhase, setActionPhase] = useState("");
  const [pickupOtp, setPickupOtp] = useState("");
  const [pickupOtpError, setPickupOtpError] = useState<string | null>(null);
  const [manualPickup, setManualPickup] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentDetailsOpen, setPaymentDetailsOpen] = useState(false);
  const [paymentReady, setPaymentReady] = useState(false);
  const [paymentAction, setPaymentAction] = useState<PaymentAction | null>(null);
  const [cashWaiting, setCashWaiting] = useState(false);
  const [proofState, setProofState] = useState<ProofState>({ busy: false, preparing: false, hasSignature: false, hasPhoto: false });
  const flow = useRef<HTMLDivElement>(null);
  const paymentSection=useRef<HTMLDivElement>(null), proofSection=useRef<HTMLDivElement>(null), pickupInput=useRef<HTMLInputElement>(null);
  const draftCallback=useRef(onDraftChange);
  useEffect(()=>{draftCallback.current=onDraftChange;},[onDraftChange]);
  useEffect(()=>{draftCallback.current(!!pickupOtp || !!proofState.unsafe);return()=>draftCallback.current(false);},[pickupOtp,proofState.unsafe]);
  useEffect(()=>{if(showProof)proofSection.current?.scrollIntoView({block:'start',behavior:'smooth'});},[showProof]);
  useEffect(() => {
    if (manualPickup) {
      pickupInput.current?.scrollIntoView({ block: 'nearest' });
      pickupInput.current?.focus({ preventScroll: true });
    }
  }, [manualPickup]);
  useEffect(() => {
    if (!ready || !ownerId) return;
    let cancelled = false;
    if (status !== 'IN_TRANSIT' || job.riderId !== ownerId) { void removeProofDraft(ownerId, job.id).catch(() => {}); return; }
    if (job.type !== 'RIDE') void readProofDraft(ownerId, job.id).then(draft => { if (!cancelled && draft) setShowProof(true); }).catch(() => {});
    return () => { cancelled = true; };
  }, [ready, ownerId, job.id, job.riderId, job.type, status]);


  async function advance(to: BookingStatus, code = pickupOtp) {
    const verifyingPickup = isRide && to === "PICKED_UP";
    if (advancePending.current || !ready || rideConfirmationError(job, to) || (to === 'DELIVERED' && !paymentReady)) return;
    if (verifyingPickup && !/^\d{6}$/.test(code)) return;
    advancePending.current = true;
    const timing = startBookingTiming("job_status");
    let outcome: "confirmed" | "recovered" | "failed" | "uncertain" = "uncertain";
    let uncertain = true;
    setUpdating(true); setActionPhase(verifyingPickup ? "Verifying pickup code…" : "Sending your booking update…");
    setPickupOtpError(null);
    try {
      const res = await fetch(`/api/bookings/${job.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...timing.headers }, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ status: to, ...(verifyingPickup ? { otp: code } : {}) }),
      });
      timing.response(res); uncertain = res.ok || res.status >= 500;
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Update failed");
      outcome = "confirmed";
      setPickupOtp("");
      onUpdated(data.booking);
      // Broadcast status change so the customer UI updates (no-op when no
      // tracking service is configured)
      try {
        const { getTrackingSocket } = await import("@/lib/socket");
        getTrackingSocket()?.emit("status:change", {
          bookingId: job.id,
          status: data.booking.status,
        });
      } catch {
        /* ignore */
      }
      if (!verifyingPickup) {
        toast({
          title: `Status: ${statusLabel(data.booking.status as BookingStatus, isRide ? "RIDE" : "DELIVERY")}`,
          description: job.refCode,
        });
      }
      if (data.booking.status === "DELIVERED") {
        setShowProof(false);
      }
    } catch (e) {
      if (uncertain) {
        setActionPhase("Checking whether your update was already saved…");
        const order = ["ACCEPTED", "PICKED_UP", "IN_TRANSIT", "DELIVERED"];
        const saved = await savedMutation<{ booking: Job }>(`/api/bookings/${job.id}`, state => state.booking?.id === job.id && state.booking.riderId === job.riderId && order.indexOf(state.booking.status) >= order.indexOf(to));
        if (saved) {
          outcome = "recovered";
          setPickupOtp("");
          onUpdated(saved.booking);
          if (saved.booking.status === "DELIVERED") setShowProof(false);
          if (!verifyingPickup) toast({ title: "Your update is saved", description: job.refCode });
          return;
        }
      }
      outcome = uncertain ? "uncertain" : "failed";
      void recovery.recheck();
      if (verifyingPickup) { setPickupOtpError(pickupCodeFeedback(e instanceof Error ? e.message : "Could not verify the pickup code.")); return; }
      toast({
        title: "Update failed",
        description: e instanceof Error ? e.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      advancePending.current = false; setUpdating(false); setActionPhase(""); timing.finish(outcome);
    }
  }

  const nextStatus = NEXT_STATUS[status];
  const customerConfirmationMessage = nextStatus ? rideConfirmationError(job, nextStatus) : null;
  const isRide = job.type === "RIDE";
  const canAdvance = nextStatus != null && (isRide || nextStatus !== "DELIVERED");
  const nextLabel = nextStatus
    ? isRide
      ? {
          ACCEPTED: "I'm on my way",
          PICKED_UP: "Verify code",
          IN_TRANSIT: "Start trip",
          DELIVERED: "Complete ride",
        }[nextStatus]
      : {
          ACCEPTED: "I'm on my way",
          PICKED_UP: "Mark as picked up",
          IN_TRANSIT: "Start delivery",
          DELIVERED: "Mark delivered",
        }[nextStatus]
    : null;

  const isDelivered = status === "DELIVERED";
  const stop = nextJobStop(job);
  const pickup = { lat: job.pickupLat, lng: job.pickupLng };
  const dropoff = { lat: job.dropoffLat, lng: job.dropoffLng };
  const destination = stop.navigation === 'pickup' ? pickup : dropoff;
  const googleMaps = 'https://www.google.com/maps/dir/?api=1';
  const directionsUrl = validRoutePoint(destination) ? `${googleMaps}&destination=${destination.lat},${destination.lng}&travelmode=driving` : null;
  const fullRouteUrl = validRoutePoint(pickup) && validRoutePoint(dropoff) ? `${googleMaps}&origin=${pickup.lat},${pickup.lng}&destination=${dropoff.lat},${dropoff.lng}&travelmode=driving` : null;
  useEffect(() => {
    const viewport = window.visualViewport;
    const screen = flow.current?.closest<HTMLElement>('.rd-job-screen');
    if (!viewport || !screen) return;
    const resize = () => {
      if (viewport.scale !== 1) return;
      screen.style.setProperty('--rd-visible-height', `${viewport.height}px`);
      screen.style.setProperty('--rd-viewport-top', `${viewport.offsetTop}px`);
    };
    resize();
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', resize);
    return () => {
      viewport.removeEventListener('resize', resize);
      viewport.removeEventListener('scroll', resize);
      screen.style.removeProperty('--rd-visible-height');
      screen.style.removeProperty('--rd-viewport-top');
    };
  }, []);
  const pickupArrived = pickupStage === 'ARRIVED';
  const arrivedAtDropoff = isRide && status === 'IN_TRANSIT' && (riderAtDropoff || !!job.customerDropoffConfirmedAt);
  const action = riderNextAction({ ...job, pickupCode: pickupOtp, paymentReady, proofOpen: showProof, riderAtDropoff });
  const awaitingPassenger = action.kind === 'confirmation';
  const ridePickup = isRide && status === 'ACCEPTED';
  const showPickupVerification = ridePickup && (pickupArrived || manualPickup);
  const showArrivalActions = ridePickup && !showPickupVerification;
  const paymentDue = action.kind === 'payment';
  const waitingForCash = paymentDue && cashWaiting && !paymentAction;
  const showPayment = paymentDue && !waitingForCash && (paymentOpen || paymentAction?.kind === 'cash_payment');
  const workPanelOpen = showPayment || showProof || detailsOpen;
  const feedback = actionPhase || (!connected ? 'Offline. Your entries are kept.'
    : recovery.error || (!ready ? 'Checking job status…' : waitingForCash ? 'Cash received · Waiting for customer confirmation' : ''));
  useEffect(() => {
    if (paymentOpen && !awaitingPassenger) paymentSection.current?.focus({ preventScroll: true });
  }, [paymentOpen, awaitingPassenger]);

  return (
    <div className="rd-flow rd-active-flow" data-details-open={detailsOpen ? '' : undefined} data-proof-open={showProof ? '' : undefined} ref={flow}>
      <JobRouteMap key={`map:${job.id}`} bookingId={job.id} stage={job.status} vehicleClass={job.vehicleClass} pickup={pickup} dropoff={dropoff} navigation={stop.navigation} layout="current" passengerRide={isRide} hideRouteTools={(ridePickup && pickupArrived || arrivedAtDropoff || paymentDue && (paymentAction?.kind === 'cash_payment' || waitingForCash) || showProof) && !detailsOpen}/>
      <div className="rd-job-sheet">
      <section className="rd-job-stop" aria-label="Next stop">
        <div className="rd-job-stop-copy">
          <p>{stop.label}</p>
          <strong>{compactAddress(stop.address) || stop.address}</strong>
          {job.customer?.name && <span className="rd-job-person">{job.customer.name}</span>}
        </div>
        {directionsUrl && <a className="rd-job-stop-link" target="_blank" rel="noopener noreferrer" href={directionsUrl} aria-label={`Navigate to ${stop.label.toLowerCase()} in Google Maps`} title="Open Google Maps"><Navigation size={19} aria-hidden="true"/> <span>Navigate</span></a>}
      </section>
      <div className="rd-job-tools">
        <Button variant="ghost" aria-expanded={detailsOpen} aria-controls={`job-details-${job.id}`} onClick={() => setDetailsOpen(!detailsOpen)}>Job details <ChevronDown size={16} aria-hidden="true"/></Button>
        {!awaitingPassenger && job.customer?.phone && <a className="rd-job-call" href={`tel:${job.customer.phone}`}><Phone size={16} aria-hidden="true"/> {isRide ? 'Call passenger' : 'Call customer'}</a>}
      </div>
      <div className="rd-job-work" hidden={!workPanelOpen}>
      {status === 'IN_TRANSIT' && <div ref={paymentSection} tabIndex={-1} className="rd-payment-panel" hidden={!showPayment}>
        <PaymentCard embedded conciseRider={paymentAction?.kind === 'cash_payment' || waitingForCash} key={`${job.id}:${status}`} bookingId={job.id} role="RIDER" actionsDisabled={!ready || !paymentDue} onActionFailure={()=>{setPaymentOpen(true);void recovery.recheck();}} onPaymentReady={setPaymentReady} onPaymentAction={setPaymentAction} onCashWaitingChange={setCashWaiting}/>
      </div>}
      {showProof && (
        <div ref={proofSection}><ProofCapture
          disabled={!ready || !paymentReady}
          onActionFailure={()=>void recovery.recheck()}
          bookingId={job.id}
          ownerId={ownerId}
          photoAlreadySaved={job.hasDeliveryPhoto ?? false}
          onProofState={setProofState}
          onClose={() => { if (!proofState.unsafe || window.confirm("Some proof details are still saving. Close proof?")) setShowProof(false); }}
          onDone={(completed) => {
            setShowProof(false);
            if (completed) onUpdated({ status: "DELIVERED" });
            void loadStatsThroughReload(onUpdated, job.id);
          }}
        /></div>
      )}
      <section id={`job-details-${job.id}`} className="rd-trip-details" aria-label="Job details" hidden={!detailsOpen}>
      <ol className="rd-job-timeline" aria-label="Trip progress">
        {STATUS_STEPS.map((step, index) => {
          const reached = index <= STATUS_STEPS.indexOf(status);
          return <li key={step} aria-current={step === status ? 'step' : undefined}>
            {reached ? <CheckCircle2 size={16} aria-hidden="true"/> : <CircleDot size={16} aria-hidden="true"/>}
            {activeJobStatusLabel(step, isRide, step === status ? pickupStage : null, step === status && arrivedAtDropoff)}
          </li>;
        })}
      </ol>
      {isRide && ['PICKED_UP', 'IN_TRANSIT'].includes(status) && <dl className="rd-confirmation-record">
        <div><dt>Boarding confirmation</dt><dd>{job.customerPickupConfirmedAt ? 'Confirmed' : 'Pending'}</dd></div>
        {status === 'IN_TRANSIT' && <div><dt>Drop-off confirmation</dt><dd>{job.customerDropoffConfirmedAt ? 'Confirmed' : 'Pending'}</dd></div>}
      </dl>}
      <details className="rd-details" onToggle={event => setPaymentDetailsOpen(event.currentTarget.open)}><summary>Payment details<ChevronDown size={16} aria-hidden="true"/></summary>{detailsOpen && paymentDetailsOpen && <PaymentCard embedded bookingId={job.id} role="RIDER" actionsDisabled summaryOnly/>}</details>
      <details className="rd-details"><summary>Route and stops<ChevronDown size={16} aria-hidden="true"/></summary>
      {/* Itinerary */}
      <div className="space-y-2 text-sm">
        <div className="flex items-start gap-2">
          <div className="grid place-items-center h-6 w-6 shrink-0 rounded-full bg-emerald-100 text-emerald-700 mt-0.5">
            <span className="h-2 w-2 rounded-full bg-emerald-600" />
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Pickup</p>
            <p className="font-medium break-words">{job.pickupLabel}</p>
          </div>
        </div>
        <div className="ml-3 border-l-2 border-dashed border-border h-3" />
        <div className="flex items-start gap-2">
          <div className="grid place-items-center h-6 w-6 shrink-0 rounded-full bg-rose-100 text-rose-700 mt-0.5">
            <span className="h-2 w-2 rounded-full bg-rose-600" />
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Drop-off</p>
            <p className="font-medium break-words">{job.dropoffLabel}</p>
          </div>
        </div>
      </div>
      {fullRouteUrl && <a className="rd-stop-link" target="_blank" rel="noopener noreferrer" href={fullRouteUrl}>View full route in Google Maps <span aria-hidden="true">↗</span></a>}
      </details>

      {/* Cargo / passenger info */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm border rounded-lg p-3 bg-muted/30">
        {isRide ? (
          <Stat label="Passengers" value={String(job.passengers ?? 1)} icon={<Users className="h-4 w-4" />} />
        ) : (
          <Stat label="Cargo" value={`${job.cargoWeightKg} kg`} icon={<Package className="h-4 w-4" />} />
        )}
        <Stat label="Distance" value={`${job.distanceKm} km`} icon={<Navigation className="h-4 w-4" />} />
        <Stat label="Your transport fare" value={`₱${riderShare(job).toFixed(2)}`} icon={<Wallet className="h-4 w-4" />} />
        {!isRide && job.cargoNotes && (
          <div className="col-span-2 sm:col-span-3 text-xs text-muted-foreground border-l-2 border-primary/40 pl-2 italic">
            {job.cargoNotes}
          </div>
        )}
      </div>

      {job.ticketId && <details className="rd-details"><summary>Optional tracking ticket<ChevronDown size={16} aria-hidden="true"/></summary><TrackingTicketCard job={job}/></details>}
      <details className="rd-details"><summary>Job options<ChevronDown size={16} aria-hidden="true"/></summary>
        <div className="rd-job-options">
          {ridePickup && !pickupArrived && !manualPickup && <Button variant="outline" disabled={!ready || updating} onClick={() => { setDetailsOpen(false); setManualPickup(true); }}>Enter 6-digit code</Button>}
          {status === 'ACCEPTED' && <ReleaseBooking id={job.id} disabled={!ready} onActionFailure={()=>void recovery.recheck()} onReleased={() => { onClose(); onUpdated({}); }} />}
          <a className="rd-stop-link" href={`mailto:fetchitsupport@gmail.com?subject=${encodeURIComponent(`Booking help · ${job.refCode}`)}`}>Get help</a>
        </div>
      </details>
      </section>
      </div>
            {!isDelivered ? (
        <div className="rd-flow-actions rd-next-action">
          <p className="rd-help rd-action-feedback" role="status">{feedback}</p>
          {actionPhase && <SlowRequestFeedback message="Still checking your update. Keep this job open."/>}
          {connected && connectionReady && recovery.error && !updating && <Button variant="outline" onClick={()=>void recovery.recheck()}>Retry booking check</Button>}
          {awaitingPassenger && <CustomerConfirmationChecklist job={job} label={action.label}/>}
          {ridePickup && <div hidden={!showArrivalActions}><PickupProgress bookingId={job.id} disabled={!ready} onStageChange={onPickupStageChange} onActionFailure={()=>void recovery.recheck()} /></div>}
          {showPickupVerification && <section className="rd-pickup-verification" aria-label="Verify passenger pickup">
            {pickupOtpError && <p id={`pickup-error-${job.id}`} role="alert" className="text-sm text-destructive">{pickupOtpError}</p>}
            {manualPickup ? <>
              <Label htmlFor={`pickup-otp-${job.id}`}>Passenger’s 6-digit code</Label>
              <Input ref={pickupInput} id={`pickup-otp-${job.id}`} inputMode="numeric" autoComplete="off" maxLength={6} placeholder="000000" value={pickupOtp} disabled={updating} onChange={event => { setPickupOtp(event.target.value.replace(/\D/g, "").slice(0, 6)); setPickupOtpError(null); }} aria-invalid={!!pickupOtpError} aria-describedby={pickupOtpError ? `pickup-error-${job.id}` : undefined} className="h-12 font-mono text-lg tracking-widest" />
              <div className="rd-action-row"><Button className="rd-service-action" disabled={!ready || updating || !/^\d{6}$/.test(pickupOtp)} onClick={() => advance('PICKED_UP')}>Verify code</Button><Button type="button" variant="outline" disabled={updating} onClick={() => { setManualPickup(false); setPickupOtpError(null); }}>{pickupArrived ? 'Use QR instead' : 'Back to pickup'}</Button></div>
            </> : <>
              <PickupQrScanner bookingId={job.id} disabled={!ready || updating} onScan={code => advance('PICKED_UP', code)} />
              <Button type="button" variant="outline" disabled={!ready || updating} onClick={() => { setManualPickup(true); setPickupOtpError(null); }}>Enter 6-digit code</Button>
            </>}
          </section>}
          {!ridePickup && !awaitingPassenger && <div className="rd-action-row">
          {action.kind === 'arrive' ? <Button className="rd-service-action" disabled={!ready || updating} onClick={onDropoffArrival}>{action.label}</Button>
            : action.kind === 'payment' ? !waitingForCash && (paymentAction ? <Button className="rd-service-action" type="submit" form={paymentAction.formId} disabled={!ready || updating || paymentAction.disabled}>{paymentAction.label}</Button> : !paymentOpen && <Button className="rd-service-action" disabled={!ready || updating} onClick={() => setPaymentOpen(true)}>{action.label}</Button>)
            : action.kind === 'proof' ? <Button className="rd-service-action" disabled={!ready || updating || !paymentReady} onClick={()=>setShowProof(true)}><ShieldCheck size={18}/>{action.label}</Button>
            : action.kind === 'submit-proof' ? <Button className="rd-service-action" type="submit" form={`delivery-proof-${job.id}`} disabled={!ready || !paymentReady || proofState.busy || updating || !proofState.hasSignature || !proofState.hasPhoto}>{proofState.preparing ? 'Preparing photo…' : proofState.busy ? 'Confirming delivery…' : 'Complete delivery'}</Button>
            : canAdvance && <Button className="rd-service-action" size="lg" onClick={()=>advance(nextStatus!)} disabled={!ready || updating || !!customerConfirmationMessage || (nextStatus === 'DELIVERED' && !paymentReady)}>{updating ? <Loader2 size={18} className="animate-spin"/> : <CheckCircle2 size={18}/>} {nextLabel}</Button>}
          </div>}
        </div>
      ) : (
        <Card className="border-emerald-300 bg-emerald-50/40">
          <CardContent className="py-4 flex items-center gap-3">
            <CheckCircle2 className="h-7 w-7 text-emerald-600" />
            <div className="flex-1">
              <p className="font-medium">{isRide ? "Ride complete" : "Delivery complete"}</p>
              <p className="text-sm text-muted-foreground">
                Recorded fare: ₱{job.totalFare.toFixed(2)}.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {isDelivered && <div className="rd-flow-actions"><Button className="rd-service-action" onClick={onClose}>Back to jobs</Button></div>}
      </div>
    </div>
  );
}

// After a successful proof submission, refresh stats.
async function loadStatsThroughReload(_onUpdated: (u: Partial<Job>) => void, _jobId: string) {
  // No-op — the dialog will close and the dashboard's own loadStats fires.
}
