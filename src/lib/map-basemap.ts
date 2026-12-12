import type { Map as LeafletMap } from "leaflet";

type Camera = { center: { lat: number; lng: number }; zoom: number };
type Maps = {
  Map: new (element: HTMLElement, options: Camera & Record<string, unknown>) => {
    moveCamera(camera: Camera): void;
    addListener(event: string, callback: () => void): { remove(): void };
  };
};

const key = process.env.NEXT_PUBLIC_GOOGLE_MAPS_DEMO_KEY?.trim();
const geoapify = process.env.NEXT_PUBLIC_GEOAPIFY_API_KEY?.trim();
const osm = '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a> contributors';
const retryDelay = 15 * 60_000;
let retryAfter = 0;
let listening = false;
let loading: Promise<Maps> | undefined;
const failures = new EventTarget();

function loadMaps() {
  const host = window as unknown as {
    google?: { maps?: Maps };
    gm_authFailure?: () => void;
    fetchItMapsReady?: () => void;
  };
  if (!listening) {
    listening = true;
    const previous = host.gm_authFailure;
    host.gm_authFailure = () => {
      failures.dispatchEvent(new Event("unavailable"));
      previous?.();
    };
  }
  if (host.google?.maps?.Map) return Promise.resolve(host.google.maps);
  return loading ??= new Promise<Maps>((resolve, reject) => {
    const script = document.createElement("script");
    const finish = () => {
      clearTimeout(timeout);
      delete host.fetchItMapsReady;
      if (host.google?.maps?.Map) resolve(host.google.maps);
      else {
        script.remove();
        loading = undefined;
        reject(new Error("Maps unavailable"));
      }
    };
    const timeout = setTimeout(finish, 8000);
    host.fetchItMapsReady = finish;
    script.onerror = finish;
    script.async = true;
    script.src = "https://maps.googleapis.com/maps/api/js?" + new URLSearchParams({
      key: key!, loading: "async", callback: "fetchItMapsReady", v: "weekly",
    });
    document.head.append(script);
  });
}

// Leaflet owns gestures, markers and bounds throughout provider changes.
export function attachBaseMap(
  L: typeof import("leaflet"),
  map: LeafletMap,
  onTileError?: () => void,
  onReady?: () => void,
) {
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let fallback: import("leaflet").TileLayer | undefined;
  let release = () => {};
  const attribution = map.attributionControl;
  const prefix = attribution?.options.prefix;

  function showFallback() {
    if (stopped || fallback) return;
    release();
    attribution?.setPrefix(typeof prefix === "string" ? prefix : false);
    const url = geoapify
      ? `https://maps.geoapify.com/v1/tile/osm-bright/{z}/{x}/{y}.png?apiKey=${encodeURIComponent(geoapify)}`
      : "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
    fallback = L.tileLayer(url, {
      maxZoom: 19,
      attribution: geoapify
        ? `Powered by <a href="https://www.geoapify.com/">Geoapify</a> · <a href="https://openmaptiles.org/">© OpenMapTiles</a> · ${osm}`
        : osm,
    });
    if (onTileError) fallback.on("tileerror", onTileError);
    if (onReady) fallback.once("tileload", onReady);
    fallback.addTo(map);
    // Google reports failures, not a remaining request count. Retry without
    // losing the active fallback or moving the user's pin.
    if (key) retry = setTimeout(() => void start(), Math.max(0, retryAfter - Date.now()));
  }

  async function start() {
    if (!key || (!fallback && Date.now() < retryAfter)) return showFallback();
    let cancelled = false;
    const layer = document.createElement("div");
    layer.style.cssText = "position:absolute;inset:0;opacity:0";
    const camera = () => {
      const { lat, lng } = map.getCenter();
      return { center: { lat, lng }, zoom: map.getZoom() };
    };
    let cleanup = () => {};
    const fail = () => {
      if (cancelled || stopped) return;
      retryAfter = Date.now() + retryDelay;
      release();
      if (fallback) retry = setTimeout(() => void start(), Math.max(0, retryAfter - Date.now()));
      else showFallback();
    };
    failures.addEventListener("unavailable", fail);
    const timeout = setTimeout(fail, 9000);
    release = () => {
      cancelled = true;
      clearTimeout(timeout);
      failures.removeEventListener("unavailable", fail);
      cleanup();
      layer.remove();
      release = () => {};
    };
    try {
      const maps = await loadMaps();
      if (cancelled) return;
      map.getContainer().prepend(layer);
      const base = new maps.Map(layer, {
        ...camera(), disableDefaultUI: true, gestureHandling: "none",
        keyboardShortcuts: false, clickableIcons: false, disableDoubleClickZoom: true,
        isFractionalZoomEnabled: true, tilt: 0,
      });
      if (cancelled) return;
      // Some provider errors replace the map instead of firing gm_authFailure.
      const errors = new MutationObserver(() => {
        if (layer.querySelector(".gm-err-container, .gm-err-message")) fail();
      });
      errors.observe(layer, { childList: true, subtree: true });
      const sync = () => base.moveCamera(camera());
      map.on("move resize", sync);
      const loaded = base.addListener("tilesloaded", () => {
        if (cancelled) return;
        clearTimeout(timeout);
        retryAfter = 0;
        fallback?.remove();
        fallback = undefined;
        attribution?.setPrefix(false);
        layer.style.opacity = "1";
        onReady?.();
      });
      cleanup = () => {
        errors.disconnect();
        map.off("move resize", sync);
        loaded.remove();
      };
    } catch {
      fail();
    }
  }

  map.once("unload", () => {
    stopped = true;
    clearTimeout(retry);
    release();
  });
  map.whenReady(() => { void start(); });
}
