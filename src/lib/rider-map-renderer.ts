import type { Coords, DoneCallback, TileEvent } from 'leaflet';
import type { RoadRoute, RoutePoint } from './road-routing';

export const STOP_TRAFFIC_RADIUS_KM = 5;
type Point = RoutePoint;
type GoogleMap = { fitBounds(bounds: unknown, padding?: number): void; getZoom(): number | undefined; setZoom(zoom: number): void; panTo(point: Point): void };
type GoogleMarker = { setPosition(point: Point): void; setMap(map: GoogleMap | null): void };
type GoogleLine = { setPath(points: Point[]): void; setMap(map: GoogleMap | null): void; setOptions(options: object): void; addListener(event: 'click', callback: () => void): void };
type GoogleTraffic = { setMap(map: GoogleMap | null): void };
export type GoogleSDK = {
  Map: new (host: HTMLElement, options: object) => GoogleMap;
  Marker: new (options: object) => GoogleMarker;
  Polyline: new (options: object) => GoogleLine;
  TrafficLayer?: new (options: { autoRefresh: boolean }) => GoogleTraffic;
  LatLngBounds: new () => { extend(point: Point): void };
  SymbolPath: { CIRCLE: unknown };
  event: { clearInstanceListeners(target: unknown): void };
};
export type RiderMap = { route(value: RoadRoute | null, alternative?: RoadRoute | null, onCompare?: () => void): void; rider(value: Point | null): void; resize(): void; zoom(change: number): void; center(point: Point): void; traffic(enabled: boolean): boolean; destroy(): void };
export function googleRiderMap(host: HTMLElement, sdk: GoogleSDK, pickup: Point, dropoff: Point): RiderMap {
  // Only constructor: route, GPS and resize updates reuse this map.
  const map = new sdk.Map(host, { center: pickup, zoom: 13, disableDefaultUI: true, gestureHandling: 'greedy', scrollwheel: false, clickableIcons: false, streetViewControl: false, fullscreenControl: false, mapTypeControl: false, colorScheme: 'LIGHT' });
  const markers = [pickup, dropoff].map((position, i) => new sdk.Marker({ position, map, title: i ? 'Drop-off' : 'Pickup', label: { text: i ? 'D' : 'P', color: '#fff', fontWeight: '700' } }));
  const line = new sdk.Polyline({ map, path: [], strokeColor: '#b94717', strokeOpacity: .95, strokeWeight: 5, zIndex: 2 });
  let rider: GoogleMarker | undefined, path = [pickup, dropoff];
  let alternateLine: GoogleLine | undefined, alternatePath: Point[] = [];
  let compare: (() => void) | undefined;
  let traffic: GoogleTraffic | undefined, disposed = false;
  const fit = () => { const bounds = new sdk.LatLngBounds(); for (const point of [...path, ...alternatePath]) bounds.extend(point); map.fitBounds(bounds, 42); };
  fit();
  return {
    route(value, alternative, onCompare) {
      path = value ? value.coordinates.map(([lng, lat]) => ({ lat, lng })) : [pickup, dropoff];
      alternatePath = alternative?.coordinates.map(([lng, lat]) => ({ lat, lng })) ?? [];
      compare = onCompare;
      line.setPath(value ? path : []);
      if (alternatePath.length && !alternateLine) {
        alternateLine = new sdk.Polyline({ path: [], strokeColor: '#eab308', strokeOpacity: 1, strokeWeight: 8, clickable: true, zIndex: 1 });
        alternateLine.addListener('click', () => compare?.());
      }
      alternateLine?.setPath(alternatePath);
      alternateLine?.setMap(alternatePath.length ? map : null);
      if (alternatePath.length) line.setOptions({ strokeColor: '#2563eb' });
      fit();
    },
    rider(point) { if (!point) { rider?.setMap(null); rider = undefined; return; } if (rider) rider.setPosition(point); else rider = new sdk.Marker({ position: point, map, title: 'Your shared location', zIndex: 10, icon: { path: sdk.SymbolPath.CIRCLE, fillColor: '#2563eb', fillOpacity: 1, strokeColor: '#fff', strokeWeight: 3, scale: 8 } }); },
    resize: fit,
    zoom(change) { map.setZoom(Math.max(3, Math.min(20, (map.getZoom() ?? 13) + change))); },
    center(point) { map.panTo(point); },
    traffic(enabled) {
      if (disposed) return false;
      try {
        if (enabled && !traffic) {
          if (!sdk.TrafficLayer) return false;
          traffic = new sdk.TrafficLayer({ autoRefresh: true });
        }
        traffic?.setMap(enabled ? map : null);
        // Blue identifies our ORS route; orange/red roads belong to Google traffic.
        line.setOptions({ strokeColor: enabled || alternatePath.length ? '#2563eb' : '#b94717', strokeOpacity: enabled ? .8 : .95 });
        return true;
      } catch {
        try { traffic?.setMap(null); } catch { /* Keep the base map usable. */ }
        traffic = undefined;
        return false;
      }
    },
    destroy() {
      disposed = true; traffic?.setMap(null); markers.forEach(marker => marker.setMap(null)); rider?.setMap(null); line.setMap(null);
      if (alternateLine) { alternateLine.setMap(null); sdk.event.clearInstanceListeners(alternateLine); }
      sdk.event.clearInstanceListeners(map); host.replaceChildren();
    },
  };
}
export function standardRiderMap(host: HTMLElement, L: typeof import('leaflet'), pickup: Point, dropoff: Point, onError: () => void, onTrafficError?: () => void, attachBase?: typeof import('./map-basemap').attachBaseMap): RiderMap {
  const map = L.map(host, { scrollWheelZoom: false, zoomControl: false, maxZoom: 19 });
  const stops = [pickup, dropoff];
  if (attachBase) attachBase(L, map, onError);
  else L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).on('tileerror', onError).addTo(map);
  stops.forEach((point, i) => {
    const icon = L.divIcon({ className: '', html: `<span style="display:block;margin:9px;width:30px;height:30px;border:3px solid white;border-radius:50%;background:${i ? '#e11d48' : '#059669'};color:white;text-align:center;line-height:24px;font-weight:bold">${i ? 'D' : 'P'}</span>`, iconSize: [48, 48], iconAnchor: [24, 24] });
    L.marker([point.lat, point.lng], { icon, title: i ? 'Drop-off' : 'Pickup' }).addTo(map);
  });
  const endpoints: [number, number][] = [[pickup.lat, pickup.lng], [dropoff.lat, dropoff.lng]];
  let points: [number, number][] = [];
  const line = L.polyline([], { color: '#b94717', weight: 5, opacity: .95 }).addTo(map);
  let alternateLine: import('leaflet').Polyline | undefined, alternatePoints: [number, number][] = [];
  let compare: (() => void) | undefined;
  let rider: import('leaflet').CircleMarker | undefined;
  let trafficLayer: import('leaflet').TileLayer | undefined;
  let refreshTraffic: ReturnType<typeof setInterval> | undefined;
  let trafficVisible = false;
  let tileLoaded = false, tileFailed = false;
  class StopTrafficLayer extends L.TileLayer {
    protected override createTile(coords: Coords, done: DoneCallback) {
      const size = this.getTileSize();
      const circles = stops.map(stop => {
        const center = map.project(stop, coords.z);
        const metersPerPixel = map.distance(stop, map.unproject(center.add([1, 0]), coords.z));
        return { x: center.x - coords.x * size.x, y: center.y - coords.y * size.y, radius: STOP_TRAFFIC_RADIUS_KM * 1000 / metersPerPixel };
      }).filter(({ x, y, radius }) => {
        const dx = Math.max(0, -x, x - size.x);
        const dy = Math.max(0, -y, y - size.y);
        return Math.hypot(dx, dy) < radius;
      });

      if (!circles.length) {
        const placeholder = document.createElement('div');
        queueMicrotask(() => done(undefined, placeholder));
        return placeholder;
      }

      // A tile can contain both stops. Same-direction paths keep the overlap visible.
      const mask = circles.map(({ x, y, radius }) =>
        `M ${x - radius} ${y} a ${radius} ${radius} 0 1 0 ${2 * radius} 0 a ${radius} ${radius} 0 1 0 ${-2 * radius} 0 Z`,
      ).join(' ');
      const tile = super.createTile(coords, done);
      tile.style.clipPath = `path("${mask}")`;
      return tile;
    }
  }
  const routeStyle = () => ({ color: trafficVisible || alternatePoints.length ? '#2563eb' : '#b94717', opacity: trafficVisible ? .8 : .95 });
  function removeTraffic() {
    clearInterval(refreshTraffic);
    refreshTraffic = undefined;
    trafficVisible = false;
    trafficLayer?.remove();
  }
  const fit = () => {
    // A route can cover just the current leg. Never lose the job markers
    // when new geometry arrives or the job sheet changes size.
    if (host.clientWidth === 0 || host.clientHeight === 0) return;
    map.invalidateSize({ pan: false, animate: false });
    map.fitBounds(L.latLngBounds([...endpoints, ...points, ...alternatePoints]), {
      padding: [38, 38], maxZoom: 16, animate: false,
    });
  };
  fit();
  return {
    route(value, alternative, onCompare) {
      points = value ? value.coordinates.map(([lng, lat]) => [lat, lng]) : [];
      alternatePoints = alternative?.coordinates.map(([lng, lat]) => [lat, lng]) ?? [];
      compare = onCompare;
      if (alternatePoints.length && !alternateLine)
        alternateLine = L.polyline([], { color: '#eab308', weight: 8, bubblingMouseEvents: false }).on('click', () => compare?.()).addTo(map);
      alternateLine?.setLatLngs(alternatePoints);
      line.setLatLngs(value ? points : []).setStyle(routeStyle()).bringToFront();
      fit();
    },
    rider(point) { if (!point) { rider?.remove(); rider = undefined; } else if (rider) rider.setLatLng([point.lat, point.lng]); else rider = L.circleMarker([point.lat, point.lng], { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 }).addTo(map); },
    resize: fit,
    zoom(change) { map.setZoom(Math.max(3, Math.min(19, map.getZoom() + change))); },
    center(point) { map.panTo([point.lat, point.lng]); },
    traffic(enabled) {
      if (!onTrafficError) return false;
      if (enabled === trafficVisible) return true;
      if (enabled) {
        if (!trafficLayer) {
          const pane = map.createPane('tomtomTraffic');
          pane.style.zIndex = '350';
          trafficLayer = new StopTrafficLayer('/api/rider/traffic-tile?z={z}&x={x}&y={y}', {
            pane: 'tomtomTraffic', minZoom: 3, maxZoom: 19, className: 'rider-traffic-tiles',
            attribution: '<a href="https://www.tomtom.com/products/traffic-apis/" target="_blank" rel="noreferrer">© TomTom</a>',
          })
            .on('loading', () => { tileLoaded = false; tileFailed = false; })
            .on('tileload', ({ tile }: TileEvent) => { if (tile.tagName === 'IMG') tileLoaded = true; })
            .on('tileerror', () => { tileFailed = true; })
            .on('load', () => { if (trafficVisible && !tileLoaded && tileFailed) onTrafficError(); });
        }
        trafficVisible = true;
        trafficLayer.addTo(map);
        refreshTraffic = setInterval(() => { if (!document.hidden) trafficLayer?.redraw(); }, 60_000);
      } else removeTraffic();
      line.setStyle(routeStyle());
      return true;
    },
    destroy() { removeTraffic(); map.remove(); host.replaceChildren(); },
  };
}
