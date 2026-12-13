'use client';

import { useEffect, useRef, useState } from 'react';
import { attachBaseMap } from '@/lib/map-basemap';
import type { Map as LeafletMap } from 'leaflet';

export type Pin = { lat: number; lng: number };
const presets = [
  { label: 'Lingayen', lat: 16.0206, lng: 120.2321 },
  { label: 'Binmaley', lat: 16.0323, lng: 120.2694 },
];

export function QaLocationPicker({ value, onChange }: { value: Pin | null; onChange: (pin: Pin | null) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const [failed, setFailed] = useState(false);
  const enabled = !!value;
  const start = useRef(value);
  useEffect(() => {
    if (!enabled || !host.current) return;
    let disposed = false;
    const node = host.current;
    void import('leaflet').then(L => {
      if (disposed) return;
      const view = L.map(node, { scrollWheelZoom: false }).setView(start.current ?? presets[0], 15);
      map.current = view;
      attachBaseMap(L, view, () => setFailed(true), () => setFailed(false));
      view.on('click', event => view.panTo(event.latlng, { animate: false }));
      view.on('moveend', () => {
        const { lat, lng } = view.getCenter().wrap();
        if (!disposed) onChange({ lat: +lat.toFixed(6), lng: +lng.toFixed(6) });
      });
      const observer = new ResizeObserver(() => view.invalidateSize({ pan: false }));
      observer.observe(node);
      view.once('unload', () => observer.disconnect());
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; map.current?.remove(); map.current = null; };
  }, [enabled, onChange]);

  return <section className="space-y-2 text-sm">
    <label className="flex items-center gap-2 font-semibold">
      <input type="checkbox" checked={enabled} onChange={event => {
        start.current = event.target.checked ? presets[0] : null;
        onChange(start.current);
      }} /> Use a test location
    </label>
    <p>Only requests from the test customer appear for this account.</p>
    {value && <>
      <div className="flex gap-2">{presets.map(({ label, lat, lng }) =>
        <button key={label} type="button" className="rounded-md border px-3 py-2" onClick={() => {
          map.current?.setView([lat, lng], 15, { animate: false });
          onChange({ lat, lng });
        }}>{label}</button>)}</div>
      <div className="relative isolate overflow-hidden rounded-lg border">
        <div ref={host} style={{ height: 'min(25dvh, 220px)' }} aria-label="Test location map" />
        <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 z-[1000] size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-orange-600 shadow" />
      </div>
      <p>{failed ? 'Map unavailable. Choose a town above.' : 'Tap or drag the map to place the pin.'}</p>
      <output className="block font-mono">{value.lat.toFixed(6)}, {value.lng.toFixed(6)}</output>
    </>}
  </section>;
}
