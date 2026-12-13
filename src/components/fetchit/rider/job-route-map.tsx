"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import { RoadDirections } from './road-directions';
import { validRoutePoint, type RoadRoute, type RoutePoint } from '@/lib/road-routing';
import { useAppStore } from '@/lib/store';
import { useRiderJobMap } from '@/hooks/use-rider-job-map';
import { STOP_TRAFFIC_RADIUS_KM } from '@/lib/rider-map-renderer';
import { Button } from '@/components/ui/button';
import { ChevronDown, LocateFixed, Maximize2, Minimize2 } from 'lucide-react';

type Fix = RoutePoint & { accuracy: number; at: number };
export function JobRouteMap({ pickup, dropoff, navigation = 'pickup', bookingId, stage = 'PENDING', vehicleClass = 'SEDAN', layout = 'preview', passengerRide = false, hideRouteTools = false }: { pickup: RoutePoint; dropoff: RoutePoint; navigation?: 'pickup' | 'dropoff' | 'none'; bookingId?: string; stage?: string; vehicleClass?: string; layout?: 'preview' | 'current'; passengerRide?: boolean; hideRouteTools?: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const routingAvailable = useAppStore(state => !!state.user?.roadRouting);
  const [road, setRoad] = useState<{ leg: string; route: RoadRoute | null; alternative?: RoadRoute | null; onCompare?: () => void } | null>(null);
  const [fix, setFix] = useState<Fix | null>(null), [now, setNow] = useState(0), [expanded, setExpanded] = useState(false);
  const [summary, setSummary] = useState<{ leg: string; text: string } | null>(null);
  const routeTools = useRef<HTMLDetailsElement>(null);
  const onRoute = useCallback((route: RoadRoute | null, alternative?: RoadRoute | null, onCompare?: () => void) => {
    setRoad({ leg: navigation, route, alternative, onCompare: onCompare && (() => {
      if (routeTools.current) routeTools.current.open = true;
      onCompare();
    }) });
  }, [navigation]);
  const onSummary = useCallback((text: string) => setSummary({ leg: navigation, text }), [navigation]);
  useEffect(() => {
    const location = (event: Event) => setFix((event as CustomEvent<Fix>).detail);
    const timer = setInterval(() => setNow(Date.now()), 5000);
    window.addEventListener('fetchit:rider-location', location);
    return () => { clearInterval(timer); window.removeEventListener('fetchit:rider-location', location); };
  }, []);
  const clock = now || Date.now();
  const fresh = fix && validRoutePoint(fix) && Number.isFinite(fix.accuracy) && fix.accuracy >= 0 && fix.accuracy <= 75 && clock - fix.at <= 30000 && fix.at - clock <= 5000 ? fix : null;
  const valid = validRoutePoint(pickup) && validRoutePoint(dropoff);
  const activeRoute = road?.leg === navigation ? road.route : null;
  const activeJob = !!bookingId && navigation !== 'none' && ['ACCEPTED', 'PICKED_UP', 'IN_TRANSIT'].includes(stage);
  const canLoadRoute = activeJob && routingAvailable;
  const activeAlternative = canLoadRoute && !hideRouteTools && road?.leg === navigation ? road.alternative : null;
  const current = layout === 'current';
  const tripTraffic = current && passengerRide && activeJob && navigation === 'dropoff' && (stage === 'PICKED_UP' || stage === 'IN_TRANSIT');
  const map = useRiderJobMap(container, pickup, dropoff, canLoadRoute ? activeRoute : null, fresh, valid, activeAlternative, activeAlternative ? road?.onCompare : undefined, tripTraffic ? "trip" : !current, activeJob);
  const mapLoaded = map.state === 'google' || map.state === 'standard';
  const tomTomTraffic = map.state === 'standard' && map.trafficProvider === 'tomtom';
  const canShowTraffic = tomTomTraffic ? activeJob : map.state === 'google' && (tripTraffic || (canLoadRoute && !!activeRoute));
  const routeControls = <>
      {activeAlternative && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="inline-flex items-center gap-2"><span className="h-1 w-5 rounded-full bg-blue-600" aria-hidden="true"/>Current route</span>
        <span className="inline-flex items-center gap-2"><span className="h-1 w-5 rounded-full bg-yellow-500" aria-hidden="true"/>Alternate route</span>
      </div>}
      {canShowTraffic && map.traffic === 'on' && <details className="rd-details"><summary>Traffic information</summary><div className="space-y-2 text-sm text-muted-foreground">
        {tomTomTraffic && <p>Live traffic is shown within about {STOP_TRAFFIC_RADIUS_KM} km of each stop.</p>}
        <p>{tomTomTraffic ? 'TomTom traffic: green · near normal speed, yellow · slower, red · heavy delays.' : 'Google traffic: green · no delays reported, orange · slower, red · delays.'}</p><p>An uncoloured road has no traffic status shown here. Its conditions may be unknown. Fetch-It estimates travel time separately.</p></div></details>}
      {canShowTraffic && map.traffic === 'unavailable' && <p className="text-xs text-muted-foreground" role="status">Traffic display could not load. Try Show traffic again. Your map and directions remain available.</p>}
      {canLoadRoute && <RoadDirections key={`${bookingId}:${navigation}`} bookingId={bookingId!} stage={stage} vehicleClass={vehicleClass} onRoute={onRoute} autoLoad={current} onSummary={current ? onSummary : undefined} />}
      {canLoadRoute && activeRoute && <p className="text-xs text-muted-foreground">Route data © <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>.</p>}
  </>;
  const trafficButton = canShowTraffic && <Button type="button" className={current ? 'min-h-12 min-w-12 bg-white text-foreground shadow-sm' : 'min-h-12 min-w-12'} variant={current ? 'outline' : map.traffic === 'on' ? 'secondary' : 'ghost'} aria-pressed={map.traffic === 'on'} onClick={map.toggleTraffic}>{map.traffic === 'on' ? 'Hide traffic' : 'Show traffic'}</Button>;
  return <section className={current ? 'rd-active-map' : 'min-w-0 space-y-2'} data-expanded={current && expanded ? '' : undefined} aria-label="Job route map">
    {valid ? <>
      <div className={current ? 'rd-active-map-canvas' : `relative z-0 ${expanded ? 'h-[420px]' : 'h-[220px] sm:h-[240px]'} w-full overflow-hidden rounded-xl border bg-white`} aria-busy={map.state === 'loading'}>
        <div ref={container} className="absolute inset-0" role="region" aria-label="Street map with pickup and drop-off markers" />
        {map.state === 'loading' && <div className="pointer-events-none absolute inset-0 grid place-items-center bg-white/90 text-sm" role="status">Loading map…</div>}
        {current && mapLoaded && <div className="absolute left-3 top-3 z-10 grid justify-items-start gap-1">
          {activeAlternative && road?.onCompare && <Button
          type="button"
          className="min-h-12 bg-white text-foreground shadow-sm"
          variant="outline"
          onClick={road.onCompare}
        >Compare routes</Button>}
          {trafficButton}
        </div>}
        {(mapLoaded || current && expanded) && <div className="absolute right-3 top-3 grid gap-1" aria-label="Map controls">
          {mapLoaded && <><Button className="min-h-12 min-w-12 bg-white text-foreground" variant="outline" aria-label="Zoom in" onClick={() => map.zoom(1)}>+</Button><Button className="min-h-12 min-w-12 bg-white text-foreground" variant="outline" aria-label="Zoom out" onClick={() => map.zoom(-1)}>−</Button></>}
          {mapLoaded && current && fresh && <Button className="min-h-12 min-w-12 bg-white text-foreground" variant="outline" aria-label="Centre on me" onClick={map.center}><LocateFixed size={19} aria-hidden="true"/></Button>}
          {current && <Button className="min-h-12 min-w-12 bg-white text-foreground" variant="outline" aria-label={expanded ? 'Show stop and actions' : 'Expand map'} title={expanded ? 'Show stop and actions' : 'Expand map'} aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize2 size={19} aria-hidden="true"/> : <Maximize2 size={19} aria-hidden="true"/>}</Button>}
        </div>}
        {current && map.state === 'error' && <p className="rd-map-message" role="status">Map unavailable. Open Google Maps for directions.</p>}
      </div>
      {current ? (canLoadRoute || canShowTraffic) && <details ref={routeTools} className="rd-active-route-tools" hidden={hideRouteTools}>
        <summary><span>{canLoadRoute ? `Route to ${navigation === 'pickup' ? 'pickup' : 'drop-off'}` : 'Live traffic'}</span><span role="status" className="rd-active-route-status">{summary?.leg === navigation ? summary.text : ''}</span><ChevronDown size={17} aria-hidden="true"/></summary>
        <div>{routeControls}</div>
      </details> : <>
        {map.state === 'error' && <p className="text-sm text-muted-foreground" role="status">Map unavailable. Use the booking addresses for directions.</p>}
        {mapLoaded && <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{map.state === 'google' ? 'Google Maps' : 'Standard map'}</span><div className="flex flex-wrap gap-1">{trafficButton}{fresh && <Button className="min-h-12" variant="ghost" onClick={map.center}>Centre on me</Button>}<Button className="min-h-12" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? 'Collapse map' : 'Expand map'}</Button></div></div>}
        {routeControls}
      </>}
    </> : <p className={current ? 'rd-map-message' : 'text-sm text-muted-foreground'}>Map unavailable. This booking has no map coordinates.</p>}
  </section>;
}
