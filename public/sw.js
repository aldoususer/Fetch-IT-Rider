// Keep a public offline page and static assets available without storing session
// responses or job data in the service worker cache.

const CACHE_VERSION = "fetchit-rider-background-v8";
const APP_SHELL = [
  "/offline.html",
  "/manifest.webmanifest",
  "/rider-logo.png",
  "/rider-icon-192.png",
  "/rider-icon-512.png",
  "/rider-favicon-32.png",
  "/rider-apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith("fetchit-rider-background-") && k !== CACHE_VERSION).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  // Only handle GETs.
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/socket.io/")) return;

  if (req.mode === "navigate") {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    event.respondWith(
      fetch(req, { signal: controller.signal })
        .catch(async () => (await (await caches.open(CACHE_VERSION)).match("/offline.html")) || Response.error())
        .finally(() => clearTimeout(timeout))
    );
    return;
  }

  if (!["style", "script", "image", "font", "manifest"].includes(req.destination)) return;

  // Stale-while-revalidate for static assets.
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

// Allow page to trigger skipWaiting via postMessage.
self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});


// The worker can run with every page closed. Persist the active account only;
// never store cookies, credentials, customer addresses or notification content.
function riderPushAccount(write, riderId) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('fetchit-rider-push-state', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('settings');
    request.onerror = () => reject(new Error('Notification state unavailable'));
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction('settings', write ? 'readwrite' : 'readonly');
      const store = tx.objectStore('settings'), operation = write ? store.put(riderId, 'rider') : store.get('rider');
      tx.oncomplete = () => { db.close(); resolve(write ? riderId : operation.result ?? null); };
      tx.onabort = tx.onerror = () => { db.close(); reject(new Error('Notification state unavailable')); };
    };
  });
}
let riderAccountWrite = Promise.resolve();
self.addEventListener('message', event => {
  if (event.data?.type !== 'RIDER_PUSH_ACCOUNT') return;
  const id = event.data.riderId;
  if (id !== null && (typeof id !== 'string' || id.length > 100)) return;
  try { if (!event.source?.url || new URL(event.source.url).origin !== self.location.origin) return; } catch { return; }
  riderAccountWrite = riderAccountWrite.catch(() => {}).then(() => riderPushAccount(true, id));
  event.waitUntil(riderAccountWrite.then(async () => {
    if (id === null) for (const notification of await self.registration.getNotifications()) notification.close();
    event.ports?.[0]?.postMessage({ok:true});
  }).catch(() => event.ports?.[0]?.postMessage({ok:false})));
});
function safeRiderPushUrl(value) {
  try { const url = new URL(value, self.location.origin); return url.origin === self.location.origin && url.pathname === '/' ? url : null; } catch { return null; }
}
self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let data; try { data = event.data?.json(); } catch { return; }
    if (!data || data.recipientRole !== 'RIDER' || !['RIDE','DELIVERY'].includes(data.category) ||
        typeof data.id !== 'string' || data.id.length > 100 || typeof data.customerId !== 'string' ||
        typeof data.title !== 'string' || data.title.length > 160 || !safeRiderPushUrl(data.url)) return;
    if (typeof data.expiresAt === 'number' && data.expiresAt <= Date.now()) return;
    await riderAccountWrite;
    if (await riderPushAccount(false) !== data.customerId) return;
    const offer = data.kind === 'offer' || typeof data.expiresAt === 'number' || data.title === 'A job was offered to you';
    const tag = offer ? 'fetchit-current-offer' : data.id;
    const expiresAt = typeof data.expiresAt === 'number' ? data.expiresAt : null;
    if (offer && expiresAt) {
      const existing = (await self.registration.getNotifications()).find(notification => notification.tag === tag);
      if (existing?.data?.riderId === data.customerId && existing.data.expiresAt > expiresAt) return;
    }
    const title = offer ? (data.category === 'RIDE' ? 'New ride offer' : 'New delivery offer') : data.title;
    const body = offer ? 'Tap to review the pickup and fare.'
      : typeof data.body === 'string' ? data.body.slice(0,500) : 'Open Fetch-It Rider to view this update.';
    await self.registration.showNotification(title, { body,
      icon:'/rider-icon-192.png', badge:'/rider-favicon-32.png', tag,
      data:{riderId:data.customerId, bookingId:safeRiderPushUrl(data.url).searchParams.get('job'), expiresAt, offer} });
    for (const client of await self.clients.matchAll({type:'window',includeUncontrolled:true})) {
      if (new URL(client.url).origin === self.location.origin) client.postMessage({type:'FETCHIT_RIDER_PUSH',riderId:data.customerId});
    }
  })());
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    await riderAccountWrite;
    const owner = await riderPushAccount(false), data = event.notification.data;
    const sameOwner = owner && owner === data?.riderId;
    const expired = sameOwner && data.offer && data.expiresAt && data.expiresAt <= Date.now();
    const id = sameOwner && !expired && typeof data.bookingId === 'string' && data.bookingId.length <= 100 ? data.bookingId : null;
    const target = new URL('/',self.location.origin);
    if (id) target.searchParams.set('job',id);
    if (expired) target.searchParams.set('tab','available');
    const windows = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const current = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (current) {
      if (id) current.postMessage({type:'RIDER_NOTIFICATION',bookingId:id});
      if (expired) current.postMessage({type:'RIDER_OFFER_EXPIRED'});
      return current.focus();
    }
    return self.clients.openWindow(target.href);
  })());
});
