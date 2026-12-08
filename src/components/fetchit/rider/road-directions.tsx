'use client';
import { planningTravelSeconds, travelTimeRange } from '@/lib/eta-policy';
import { startBookingTiming } from '@/lib/booking-client-timing';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { routeProgress, type RoadRoute, type RoutePoint } from '@/lib/road-routing';
import { useBookingRouteChange } from '@/hooks/use-booking-route-change';
import { formatRouteFare, routeChangeLeg, type RouteChangeQuote } from '@/lib/route-change-types';

type Fix = RoutePoint & { accuracy: number; at: number };
export function RoadDirections({ bookingId, stage, vehicleClass = 'SEDAN', onRoute, autoLoad = false, onSummary }: { bookingId: string; stage: string; vehicleClass?: string; onRoute: (route: RoadRoute | null, alternative?: RoadRoute | null, onCompare?: () => void) => void; autoLoad?: boolean; onSummary?: (summary: string) => void }) {
  const [route, setRoute] = useState<RoadRoute | null>(null), [error, setError] = useState('');
  const [alternative, setAlternative] = useState<RoadRoute | null>(null);
  const [quote, setQuote] = useState<RouteChangeQuote | null>(null);
  const [comparing, setComparing] = useState(false);
  const compareButton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false), [offline, setOffline] = useState(false), [fix, setFix] = useState<Fix | null>(null), [now, setNow] = useState(0);
  const pending = useRef(false), request = useRef(0), lastAttempt = useRef(0), deviations = useRef(0), abort = useRef<AbortController | null>(null);
  const autoAttempted = useRef(false);
  const approvedId = useRef<string | null>(null);
  const routeChange = useBookingRouteChange(bookingId, !!routeChangeLeg(stage));
  const awaitingApproval = routeChange.latest?.status === 'PENDING';
  useEffect(() => {
    const location = (event: Event) => setFix((event as CustomEvent<Fix>).detail);
    const connection = () => setOffline(!navigator.onLine);
    const timer = setInterval(() => setNow(Date.now()), 5000);
    connection(); window.addEventListener('fetchit:rider-location', location); window.addEventListener('online', connection); window.addEventListener('offline', connection);
    return () => { request.current++; abort.current?.abort(); pending.current = false; autoAttempted.current = false; clearInterval(timer); window.removeEventListener('fetchit:rider-location', location); window.removeEventListener('online', connection); window.removeEventListener('offline', connection); };
  }, []);
  const publish = useCallback((selected: RoadRoute, alternate: RoadRoute | null) => {
    setRoute(selected); setAlternative(alternate); setComparing(false);
    onRoute(selected, alternate, alternate ? () => setComparing(true) : undefined);
    deviations.current = 0;
  }, [onRoute]);
  const load = useCallback(async () => {
    if (pending.current || !navigator.onLine) return;
    autoAttempted.current = true;
    pending.current = true; setBusy(true); setError(''); lastAttempt.current = Date.now();
    const generation = ++request.current, controller = new AbortController(); abort.current = controller;
    const timing = startBookingTiming("road_route");
    let outcome: "confirmed" | "failed" | "superseded" = "failed";
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/route`, { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json', ...timing.headers }, body: '{}' });
      timing.response(response);
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.route) throw new Error(data?.error || 'Route could not load. Please retry.');
      if (generation !== request.current) { outcome = "superseded"; return; }
      outcome = "confirmed";
      approvedId.current = data.approvedId ?? null;
      setQuote(data.quote ?? null);
      publish(data.route, data.quote ? data.alternative ?? null : null);
    } catch (failure) {
      if (generation === request.current) setError(controller.signal.aborted ? 'Route took too long to load. Please retry.' : failure instanceof Error ? failure.message : 'Route unavailable.');
    } finally { timing.finish(outcome); clearTimeout(timeout); if (generation === request.current) { pending.current = false; setBusy(false); } }
  }, [bookingId, publish]);
  useEffect(() => {
    const approved = routeChange.approved;
    if (!approved || approved.id === approvedId.current) return;
    approvedId.current = approved.id;
    request.current++;
    abort.current?.abort();
    pending.current = false;
    setBusy(false);
    setQuote(null);
    publish(approved.route, null);
  }, [publish, routeChange.approved]);
  useEffect(() => {
    if (!autoLoad || autoAttempted.current || offline || document.hidden || !fix) return;
    const age = Date.now() - fix.at;
    if (age >= -5_000 && age <= 30_000 && fix.accuracy >= 0 && fix.accuracy <= 100) void load();
  }, [autoLoad, fix, load, offline]);
  const progress = route && fix && !offline ? routeProgress(route, fix, now || Date.now()) : null;
  useEffect(() => {
    if (!route || !progress || offline || awaitingApproval) return;
    deviations.current = progress.offRoute ? deviations.current + 1 : 0;
    // Only distinct, freshly published GPS fixes count. A timer tick cannot
    // manufacture another deviation or consume another provider request.
    if (!comparing && deviations.current >= 2 && Date.now() - lastAttempt.current >= 90000) void load();
  }, [fix?.at]);
  const current = route && progress && !progress.offRoute ? route.steps[progress.stepIndex] : null;
  const next = route && progress ? route.steps[progress.stepIndex + 1] : null;
  const estimate = (path: RoadRoute) => planningTravelSeconds(path.distanceMeters, path.durationSeconds, vehicleClass);
  const formatDistance = (meters: number) => (meters / 1000).toFixed(2) + ' km';
  const comparisonMeters = quote?.currentRemainingMeters ?? null;
  const comparisonSeconds = route && comparisonMeters !== null && route.distanceMeters > 0
    ? planningTravelSeconds(comparisonMeters, route.durationSeconds * comparisonMeters / route.distanceMeters, vehicleClass) : null;
  const timeDifference = alternative && comparisonSeconds !== null ? estimate(alternative) - comparisonSeconds : 0;
  const minutesDifference = Math.round(Math.abs(timeDifference) / 60);
  const distanceDifference = alternative && comparisonMeters !== null ? alternative.distanceMeters - comparisonMeters : 0;
  const routeEstimate = route ? travelTimeRange(estimate(route)) : '';
  const routeSummary = awaitingApproval ? 'Waiting for customer' : routeChange.latest?.status === 'APPROVED' ? 'Route approved' :
    routeChange.latest?.status === 'DECLINED' ? 'Route declined' : busy ? 'Loading route…' : error ? 'Route unavailable · Retry' :
    offline ? 'Offline' : route ? `${formatDistance(route.distanceMeters)} · ${routeEstimate} min` : autoLoad ? 'Waiting for GPS' : '';
  useEffect(() => { onSummary?.(routeSummary); }, [onSummary, routeSummary]);
  return <section className="rd-directions" aria-label="Road directions" aria-busy={busy}>
    <div className="rd-directions-heading">{!autoLoad && <strong>{'Route to ' + (stage === 'ACCEPTED' ? 'pickup' : 'drop-off')}</strong>}<Button className="min-h-12" variant="outline" disabled={busy || offline} onClick={()=>void load()}>{busy ? 'Loading route…' : error && autoLoad ? 'Retry route' : route ? 'Refresh route' : 'Load route'}</Button></div>
    {offline && <p role="status">You’re offline. Saved directions may be outdated.</p>}
    {error && <p role="status">{error} You can still use the external navigation link.</p>}
    {routeChange.latest?.status === 'EXPIRED' && <p role="status">Route request expired. Refresh the route to send another.</p>}
    {route && <>
      <p>{!autoLoad && <>{formatDistance(route.distanceMeters)} · Estimated {routeEstimate} min </>}<span className="rd-help">ETA excludes live traffic.</span></p>
      {alternative && <Button ref={compareButton} className="min-h-12" variant="outline" disabled={busy || awaitingApproval} onClick={() => setComparing(true)}>Compare alternate route</Button>}
      <div className="rd-current-stop" aria-live="polite">{progress?.offRoute ? <><strong>You appear to be off route</strong><p>{busy ? 'Updating directions…' : 'Refresh the route when it is safe to do so.'}</p></> : progress?.arrived ? <><strong>You’re near the destination</strong><p>Confirm the address before marking arrival. Navigation does not update the booking.</p></> : current ? <><strong>{current.instruction}</strong><p>{next ? `In about ${progress!.toTurnMeters} m: ${next.instruction}` : `${progress!.remainingMeters} m remaining`}</p></> : <p>Waiting for a fresh, accurate shared location. Directions below remain available.</p>}</div>
      <details><summary>All turn instructions</summary><ol>{route.steps.map((step, i)=><li key={i}><span>{step.instruction}</span><small>{step.distance >= 1000 ? (step.distance / 1000).toFixed(1) + ' km' : Math.round(step.distance) + ' m'}</small></li>)}</ol></details>
      <p className="rd-help">Road guidance uses a car profile; motorcycle and tricycle access rules may differ. Follow road signs and your approved operating area.</p>
      <a className="rd-routing-credit" href="https://openrouteservice.org/" target="_blank" rel="noreferrer">Directions © openrouteservice / HeiGIT</a>
    </>}
    {route && alternative && quote && <Dialog open={comparing} onOpenChange={open => { if (!routeChange.busy) setComparing(open); }}>
      <DialogContent onCloseAutoFocus={event => { event.preventDefault(); compareButton.current?.focus({ preventScroll: true }); }}>
        <DialogHeader>
          <DialogTitle>Propose the alternate route?</DialogTitle>
          <DialogDescription>Keep following your current route until the customer approves.</DialogDescription>
        </DialogHeader>
        <dl className="grid gap-3 text-sm">
          {comparisonMeters !== null && comparisonSeconds !== null && <div className="flex flex-wrap justify-between gap-2"><dt>Current route remaining</dt><dd>{formatDistance(comparisonMeters)} · {travelTimeRange(comparisonSeconds)} min</dd></div>}
          <div className="flex flex-wrap justify-between gap-2"><dt>Yellow route</dt><dd>{formatDistance(alternative.distanceMeters)} · {travelTimeRange(estimate(alternative))} min</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt>{quote.fareCents === quote.previousFareCents ? 'Fare stays the same' : 'Fare if approved'}</dt><dd className="font-semibold">{quote.fareCents !== quote.previousFareCents && <span className="mr-2 font-normal line-through">{formatRouteFare(quote.previousFareCents)}</span>}{formatRouteFare(quote.fareCents)}</dd></div>
        </dl>
        {comparisonMeters !== null && <p className="text-sm">{minutesDifference === 0 ? 'About the same travel time' : `About ${minutesDifference} min ${timeDifference < 0 ? 'faster' : 'slower'}`} · {Math.abs(distanceDifference) < 5 ? 'About the same distance' : `${formatDistance(Math.abs(distanceDifference))} ${distanceDifference < 0 ? 'shorter' : 'longer'}`}</p>}
        <p className="text-xs text-muted-foreground">Estimates exclude live traffic.</p>
        {routeChange.error && <p role="alert" className="text-sm text-destructive">{routeChange.error}</p>}
        {awaitingApproval && <p role="status" className="text-sm">Waiting for the customer to review your request.</p>}
        <DialogFooter>
          <Button variant="outline" className="min-h-12" disabled={routeChange.busy} onClick={() => setComparing(false)}>Close</Button>
          <Button className="min-h-12" disabled={busy || offline || awaitingApproval || routeChange.busy} onClick={async () => {
            if (await routeChange.submit('POST', { quote: quote.token, currentRoute: route, route: alternative })) {
              setQuote(null);
              publish(route, null);
            }
          }}>{routeChange.busy ? 'Sending…' : 'Ask customer'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </section>;
}
