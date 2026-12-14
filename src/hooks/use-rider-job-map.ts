'use client';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { attachBaseMap } from '@/lib/map-basemap';
import { GOOGLE_MAP_FAILURE, loadRiderGoogleMaps } from '@/lib/rider-google-maps';
import { googleRiderMap, standardRiderMap, type RiderMap } from '@/lib/rider-map-renderer';
import type { RoadRoute, RoutePoint } from '@/lib/road-routing';

// A provider may throw while removing a detached map or a traffic overlay.
// Clear the reference first so a failed teardown cannot break the receipt.
function disposeMap(adapter: { current: RiderMap | null }) {
  const map = adapter.current;
  adapter.current = null;
  try { map?.destroy(); } catch { console.warn("Rider map cleanup failed"); }
}

type TrafficProvider = 'google' | 'tomtom' | null;

export function useRiderJobMap(host: RefObject<HTMLDivElement | null>, pickup: RoutePoint, dropoff: RoutePoint, road: RoadRoute | null, rider: RoutePoint | null, valid: boolean, alternative?: RoadRoute | null, onCompare?: () => void, autoTraffic: boolean | 'trip' = true, activeJob = false) {
  const adapter = useRef<RiderMap | null>(null), latest = useRef({ road, rider, alternative, onCompare, autoTraffic });
  const [state, setState] = useState<'loading' | 'google' | 'standard' | 'error'>('loading');
  const [traffic, setTraffic] = useState<'off' | 'on' | 'unavailable'>('off');
  const [trafficProvider, setTrafficProvider] = useState<TrafficProvider>(null);
  const provider = useRef<TrafficProvider>(null);
  const trafficEnabled = useRef(false);
  const setMapTraffic = useCallback((enabled: boolean) => {
    if (!adapter.current) return;
    const success = adapter.current.traffic(enabled);
    trafficEnabled.current = success && enabled;
    setTraffic(success ? enabled ? 'on' : 'off' : enabled ? 'unavailable' : 'off');
  }, []);
  useEffect(() => {
    const wasLoaded = !!latest.current.road;
    const enteringTrip = autoTraffic === 'trip' && latest.current.autoTraffic !== 'trip';
    latest.current.autoTraffic = autoTraffic;
    Object.assign(latest.current, { road, alternative, onCompare });
    adapter.current?.route(road, alternative, onCompare);
    if (!provider.current) return;
    // Keep the rider's choice through route reloads and the transition to IN_TRANSIT.
    if (autoTraffic === 'trip') {
      if (enteringTrip) setMapTraffic(true);
    } else if (provider.current === 'google') {
      setMapTraffic(!!road && (trafficEnabled.current || autoTraffic && !wasLoaded));
    }
  }, [road, alternative, onCompare, autoTraffic, setMapTraffic]);
  useEffect(() => {
    if (!activeJob && provider.current === 'tomtom') setMapTraffic(false);
  }, [activeJob, setMapTraffic]);
  useEffect(() => { latest.current.rider = rider; adapter.current?.rider(rider); }, [rider?.lat, rider?.lng]);
  useEffect(() => {
    const element = host.current;
    if (!valid || !element) return;
    let disposed = false, started = false, fallingBack = false;
    const controller = new AbortController();
    const sync = () => { adapter.current?.route(latest.current.road, latest.current.alternative, latest.current.onCompare); adapter.current?.rider(latest.current.rider); };
    const fallback = async (tomTom = false) => {
      if (disposed || fallingBack) return;
      fallingBack = true; trafficEnabled.current = false; setTraffic('off'); disposeMap(adapter);
      provider.current = null;
      setTrafficProvider(null);
      try {
        const L = await import('leaflet');
        if (disposed) return;
        adapter.current = standardRiderMap(element, L, pickup, dropoff, () => { if (!disposed) setState('error'); }, tomTom ? () => {
          if (disposed || !trafficEnabled.current) return;
          setMapTraffic(false);
          setTraffic('unavailable');
        } : undefined, attachBaseMap);
        provider.current = tomTom ? 'tomtom' : null;
        setTrafficProvider(provider.current);
        sync();
        if (tomTom && latest.current.autoTraffic === 'trip') setMapTraffic(true);
        setState('standard');
      } catch { if (!disposed) setState('error'); }
    };
    const start = async () => {
      if (disposed || started) return;
      started = true;
      const timer = setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch('/api/rider/map-session', { method: 'POST', signal: controller.signal });
        const data = await response.json();
        if (disposed) return;
        if (response.ok && data.provider === 'standard' && data.traffic === 'tomtom') { await fallback(true); return; }
        if (!response.ok || data.provider !== 'google' || typeof data.key !== 'string') { await fallback(); return; }
        const sdk = await loadRiderGoogleMaps(data.key);
        if (disposed || fallingBack) return;
        adapter.current = googleRiderMap(element, sdk, pickup, dropoff);
        provider.current = 'google';
        setTrafficProvider('google');
        trafficEnabled.current = false; setTraffic('off');
        sync();
        const mode = latest.current.autoTraffic;
        setMapTraffic(mode === 'trip' || (mode && !!latest.current.road));
        setState('google');
      } catch { if (!disposed) await fallback(); }
      finally { clearTimeout(timer); }
    };
    const failed = () => { void fallback(); };
    window.addEventListener(GOOGLE_MAP_FAILURE, failed);
    const resize = new ResizeObserver(() => adapter.current?.resize()); resize.observe(element);
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); void start(); } }, { rootMargin: '100px' });
    if (observer) observer.observe(element); else void start();
    return () => { disposed = true; controller.abort(); observer?.disconnect(); resize.disconnect(); window.removeEventListener(GOOGLE_MAP_FAILURE, failed); disposeMap(adapter); };
    // Route, GPS, stage and resize updates must not create billable maps.
  }, [host, pickup.lat, pickup.lng, dropoff.lat, dropoff.lng, valid, setMapTraffic]);
  return { state, traffic, trafficProvider, toggleTraffic: () => {
    const enabled = !trafficEnabled.current;
    if (provider.current === 'tomtom' ? activeJob : latest.current.autoTraffic === 'trip' || !!latest.current.road) setMapTraffic(enabled);
  }, zoom: (change: number) => adapter.current?.zoom(change), center: () => { if (latest.current.rider) adapter.current?.center(latest.current.rider); } };
}
