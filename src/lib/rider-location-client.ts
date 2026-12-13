'use client';
export type RiderFix = { simulatedFor?: string; lat: number; lng: number; accuracy: number; capturedAt: number };
const ACCEPT_FIX_MAX_AGE_MS = 25_000; // Leave time for the server's 30-second limit.
const ACCEPT_GPS_WAIT_MS = 3_000;
const PERMISSION_WAIT_MS = 350;

class LocationTimeout extends Error {
  constructor() { super('Location timed out. Move near a window or outdoors and retry.'); }
}

async function within<T>(work: Promise<T>, timeout: number): Promise<T | undefined> {
  let timer: number | ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<undefined>(resolve => { timer = setTimeout(resolve, timeout); })]);
  } finally { clearTimeout(timer); }
}

// Per-page memory only. Never persist precise location or reuse another account's fix.
let recent: { userId: string; fix: RiderFix } | null = null;
function usable(fix: RiderFix, maximumAge = ACCEPT_FIX_MAX_AGE_MS) {
  return [fix.lat, fix.lng, fix.accuracy, fix.capturedAt].every(Number.isFinite) && Math.abs(fix.lat) <= 90 && Math.abs(fix.lng) <= 180 && fix.accuracy >= 0 && fix.accuracy <= 100 && Date.now() - fix.capturedAt <= maximumAge && fix.capturedAt <= Date.now() + 5000;
}
export function rememberRiderLocation(userId: string, fix: RiderFix) {
  if (usable(fix, 30000) && (!recent || recent.userId !== userId || fix.capturedAt >= recent.fix.capturedAt)) recent = { userId, fix: { ...fix } };
}
export function clearRiderLocation(userId: string) { if (recent?.userId === userId) recent = null; }
export function captureRiderLocation(maximumAge = 0, timeout = 15_000): Promise<RiderFix> {
  if (!window.isSecureContext || !navigator.geolocation) return Promise.reject(new Error('Location sharing needs HTTPS and a supported browser.'));
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(position => {
      const fix = { lat: position.coords.latitude, lng: position.coords.longitude, accuracy: position.coords.accuracy, capturedAt: position.timestamp };
      if (!usable(fix, 30000)) return reject(new Error('Location is too approximate. Move outdoors and retry.'));
      resolve(fix);
    }, error => reject(error.code === 3 ? new LocationTimeout() : new Error(error.code === 1 ? 'Location permission is blocked. Allow location in this site’s browser settings, then retry.' : 'Turn on your phone’s location service, then retry.')),
    { enableHighAccuracy: true, maximumAge, timeout });
  });
}
export async function acceptanceLocation(userId: string, canUseSharedLocation = false): Promise<RiderFix | undefined> {
  if (recent?.userId === userId && recent.fix.simulatedFor === userId && usable(recent.fix)) return { ...recent.fix };
  // Permission can be revoked after the last watch callback. Respect that change.
  let permission: PermissionStatus | undefined;
  try {
    const query = navigator.permissions?.query({ name: 'geolocation' });
    permission = query && await within(query, PERMISSION_WAIT_MS);
  } catch {
    // Browsers without Permissions API still enforce permission in getCurrentPosition.
  }
  if (permission?.state === 'denied') {
    clearRiderLocation(userId);
    throw new Error('Location permission is blocked. Allow location in your browser’s site settings, then retry.');
  }
  if (permission?.state === 'granted' && recent?.userId === userId && usable(recent.fix)) return { ...recent.fix };
  let fix: RiderFix;
  try {
    // The native timer can pause while the page is hidden or permission is pending.
    const captured = await within(captureRiderLocation(ACCEPT_FIX_MAX_AGE_MS, ACCEPT_GPS_WAIT_MS), ACCEPT_GPS_WAIT_MS);
    if (!captured) throw new LocationTimeout();
    fix = captured;
  } catch (error) {
    if (!(error instanceof LocationTimeout) || permission?.state !== 'granted') throw error;
    if (recent?.userId === userId && usable(recent.fix)) return { ...recent.fix };
    if (canUseSharedLocation) return undefined;
    throw error;
  }
  if (!usable(fix)) throw new Error('Your location is out of date. Refresh location and try again.');
  rememberRiderLocation(userId, fix);
  return fix;
}
