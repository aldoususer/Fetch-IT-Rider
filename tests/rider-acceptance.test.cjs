const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript');
function load(file, imports = {}, globals = {}) { const feeGuard = { readRiderFeeOfferPause: async () => null, readRiderFeeOfferPauses: async () => new Map() }; imports = { './rider-fee-offer-pause': feeGuard, '@/lib/rider-fee-offer-pause': feeGuard, ...imports };
  imports = {'./rider-cancellation-policy':require('./helpers/cancellation-policy.cjs'),'./rider-cancellation':{},...imports};
  imports = { "./booking-client-timing": { startBookingTiming: () => ({ headers: {}, response() {}, finish() {} }) }, "./booking-mutation-client": { savedMutation: async () => null }, ...imports };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, Date, Error, Response, AbortSignal, setTimeout, clearTimeout, console, require(name) { if (name === './qa-dispatch' || name === '@/lib/qa-dispatch') return require('./qa-dispatch.cjs');  if (!(name in imports)) throw Error(name); return imports[name]; }, ...globals });
  return exports;
}
const fix = (age = 0, extra = {}) => ({ lat: 16.0206, lng: 120.2321, accuracy: 10, capturedAt: Date.now() - age, ...extra });
function client(timers = {}) {
  let permission = 'granted', captures = 0, options, point = fix();
  const navigator = { permissions: { query: async () => ({ state: permission }) }, geolocation: { getCurrentPosition(success, failure, settings) { captures++; options = settings; success({ coords: { latitude: point.lat, longitude: point.lng, accuracy: point.accuracy }, timestamp: point.capturedAt }); } } };
  const api = load('src/lib/rider-location-client.ts', {}, { window: { isSecureContext: true }, navigator, ...timers });
  return { api, navigator, setPermission(value) { permission = value; }, setPoint(value) { point = value; }, get captures() { return captures; }, get options() { return options; } };
}
test('fresh accurate account-scoped fixes avoid another GPS acquisition', async () => {
  const h = client(), saved = fix(20_000); h.api.rememberRiderLocation('rider-a', saved);
  assert.equal((await h.api.acceptanceLocation('rider-a')).capturedAt, saved.capturedAt); assert.equal(h.captures, 0);
  await h.api.acceptanceLocation('rider-b'); assert.equal(h.captures, 1); assert.equal(h.options.maximumAge, 25_000); assert.equal(h.options.timeout, 3_000);
});
test('stale, inaccurate and cleared fixes require device acquisition', async () => {
  for (const value of [fix(26_000), fix(0, { accuracy: 101 }), fix(0, { lat: 999 })]) {
    const h = client(); h.api.rememberRiderLocation('r', value); await h.api.acceptanceLocation('r'); assert.equal(h.captures, 1);
  }
  const h = client(); h.api.rememberRiderLocation('r', fix()); h.api.clearRiderLocation('r'); await h.api.acceptanceLocation('r'); assert.equal(h.captures, 1);
});
test('revoked permission clears the cache; unsupported permission queries use the browser permission check', async () => {
  const h = client(); h.api.rememberRiderLocation('r', fix()); h.setPermission('denied'); await assert.rejects(h.api.acceptanceLocation('r'), /blocked/); assert.equal(h.captures, 0);
  h.setPermission('granted'); await h.api.acceptanceLocation('r'); assert.equal(h.captures, 1);
  h.navigator.permissions.query = async () => { throw Error('Unsupported'); }; await h.api.acceptanceLocation('r'); assert.equal(h.captures, 2);
});
test('a stalled permission lookup cannot hold up a valid device reading', async () => {
  const deadlines = [];
  const h = client({ setTimeout(callback, ms) { deadlines.push(ms); queueMicrotask(callback); }, clearTimeout() {} });
  h.navigator.permissions.query = () => new Promise(() => {});
  assert.equal((await h.api.acceptanceLocation('r')).accuracy, 10);
  assert.deepEqual(deadlines, [350, 3000]);
});
test('a GPS callback that never arrives releases the tap after three seconds', async () => {
  const deadlines = [];
  const h = client({ setTimeout(callback, ms) { deadlines.push(ms); if (ms === 3000) queueMicrotask(callback); }, clearTimeout() {} });
  h.navigator.geolocation.getCurrentPosition = () => {};
  assert.equal(await h.api.acceptanceLocation('r', true), undefined);
  await assert.rejects(h.api.acceptanceLocation('r'), /timed out/);
  h.setPermission('prompt');
  await assert.rejects(h.api.acceptanceLocation('r', true), /timed out/);
  assert.deepEqual(deadlines, [350, 3000, 350, 3000, 350, 3000]);
});
test('one matched-offer PATCH can request the location already shared by this device', async () => {
  const requests = [];
  const api = load('src/lib/rider-acceptance-client.ts', { './rider-location-client': { acceptanceLocation: async (_, matched) => { assert(matched); } } }, {
    window: { Notification: {} }, Notification: { permission: 'granted' }, fetch: async (_, init) => { requests.push(JSON.parse(init.body)); return Response.json({ booking: { id: 'job', riderId: 'r', status: 'ACCEPTED' } }); },
  });
  await api.acceptRiderBooking('job', 'r', undefined, true);
  assert.deepEqual(requests, [{ status: 'ACCEPTED', useSharedLocation: true }]);
});
test('acceptance performs one PATCH containing the fix, with no separate location upload', async () => {
  const h = client(); h.api.rememberRiderLocation('r', fix(1000)); const requests = [], phases = [];
  const api = load('src/lib/rider-acceptance-client.ts', { './rider-location-client': h.api }, {
    window: { Notification: {} }, Notification: { permission: 'granted' }, fetch: async (url, init) => { requests.push({ url, ...init }); return Response.json({ booking: { id: 'job', riderId: 'r', status: 'ACCEPTED' } }); },
  });
  assert.equal((await api.acceptRiderBooking('job', 'r', phase => phases.push(phase))).status, 'ACCEPTED');
  assert.equal(h.captures, 0); assert.equal(requests.length, 1); assert.equal(requests[0].url, '/api/bookings/job'); assert.equal(requests[0].method, 'PATCH');
  const body = JSON.parse(requests[0].body); assert.equal(body.status, 'ACCEPTED'); assert.equal(body.location.accuracy, 10); assert.deepEqual(phases, ['location', 'accepting']);
});
test('ambiguous acceptance never retries automatically or reports success', async () => {
  let requests = 0;
  const api = load('src/lib/rider-acceptance-client.ts', { './rider-location-client': { acceptanceLocation: async () => fix() } }, { window: { Notification: {} }, Notification: { permission: 'granted' }, fetch: async () => { requests++; throw Error('Network timeout'); } });
  await assert.rejects(api.acceptRiderBooking('job', 'r'), /check Active/); assert.equal(requests, 1);
});
test('notification refusal prevents location acquisition and acceptance', async () => {
  let captures = 0;
  const api = load('src/lib/rider-acceptance-client.ts', { './rider-location-client': { acceptanceLocation: async () => { captures++; return fix(); } } }, { window: { Notification: {} }, Notification: { permission: 'denied' } });
  await assert.rejects(api.acceptRiderBooking('job', 'r'), /notifications/); assert.equal(captures, 0);
});

const roads = load('src/lib/road-routing.ts'), policy = load('src/lib/matching-policy.ts', { './road-routing': roads });
function reservation({ online = true, subscription = true, approved = true, vehicle = 'SEDAN', active = 0, newer = false, phase = null } = {}) {
  let presence = { isOnline: online, lat: 16, lng: 120, locationAt: new Date(Date.now() - (newer ? 0 : 60000)), locationAccuracy: 10, updatedAt: new Date() }, writes = 0; const sequence = [];
  const tx = { $queryRaw: async () => sequence.push('user lock'), autoDispatch: { findUnique: async () => phase ? { phase } : null },
    riderPresence: { updateMany: async ({ where, data }) => { assert.equal(sequence[0], 'user lock'); assert.equal(where.userId, 'r'); assert.equal(where.isOnline, true); if (presence.isOnline && data.locationAt >= presence.locationAt) { presence = { ...presence, ...data, updatedAt: new Date() }; writes++; } } },
    user: { findUnique: async () => ({ role: 'RIDER', isBanned: false, riderProfile: { vehicleClass: vehicle }, riderPresence: presence }) },
    customerPushSubscription: { findFirst: async ({ where }) => { assert.equal(where.deviceId, 'current-device'); return subscription ? { id: 'sub' } : null; } }, booking: { count: async () => active },
  };
  const api = load('src/lib/dispatch.ts', { './matching-policy': policy, './job-expiry': { requestHasExpired: () => false }, './demo-payments': {}, './rider-eligibility': { riderCanTakeBooking: async () => approved }, './payment-policy': { isDemoPayment: () => false }, './booking-events': {}, './push-delivery': {}, './platform-policy': {} });
  return { run: value => api.reserveAvailableRider(tx, 'r', { id: 'b', status: 'PENDING', vehicleClass: 'SEDAN', paymentMethod: 'CASH' }, new Date(), false, { deviceId: 'current-device', location: value }), get presence() { return presence; }, get writes() { return writes; } };
}

test('shared GPS fallback is limited to a live match and the online device without refreshing its timestamp', async () => {
  async function attempt({ status = 'MATCHED', riderId = 'r', onlineDeviceId = 'current-device', age = 0, expired = false } = {}) {
    let booking = { id: 'b', status, riderId, type: 'RIDE', paymentMethod: 'CASH', excludedRiderIds: [], etaMinutes: 3,
      assignmentExpiresAt: new Date(Date.now() + (expired ? -1000 : 40000)) };
    const presence = { onlineDeviceId, isOnline: true, lat: 16, lng: 120, locationAccuracy: 10, locationAt: new Date(Date.now() - age) };
    let locked = false, accepted = 0;
    const tx = { $queryRaw: async () => {}, booking: { findUnique: async () => booking, update: async ({ data }) => { accepted++; return booking = { ...booking, ...data }; } },
      riderPresence: { findUnique: async () => { assert(locked); return presence; } } };
    class DispatchError extends Error { constructor(message) { super(message); this.status = 409; } }
    const api = load('src/app/api/bookings/[id]/route.ts', {
      'next/server': { NextResponse: Response }, 'next/headers': { cookies: async () => ({ get: () => ({ value: 'current-device' }) }) },
      '@/lib/matching-policy': policy, '@/lib/dispatch': { DispatchError, reserveAvailableRider: async () => { locked = true; } },
      '@/lib/booking-telemetry': { withBookingTelemetry: (_, fn) => fn, timeBooking: (_, fn) => fn() },
      '@/lib/booking-transaction': { bookingTransaction: (_, fn) => fn(tx), timedDatabase: value => value },
      '@/lib/db': { db: { booking: { findUniqueOrThrow: async () => booking } } },
      '@/lib/rider-access': { getRiderSession: async () => ({ uid: 'r', role: 'RIDER' }) },
      '@/lib/request-guard': { withRequestLog: (_, fn) => fn, limitRequests: async () => {}, RateLimitError: class extends Error {} },
      '@/lib/payment-policy': { isDemoPayment: () => false }, '@/lib/ride-confirmation-policy': { rideConfirmationError: () => null },
      '@/lib/db-data': { bookingView: value => value }, '@/lib/booking-events': { recordBookingEvent: async () => {} },
      '@/lib/ticket': { buildTicketSnapshot: () => null }, '@/lib/demo-payments': {}, '@/lib/constants': {}, '@/lib/fare': {},
      '@/lib/job-privacy': {}, '@/lib/delivery-challenge': {}, '@/lib/payments': {}, '@/lib/receipt-email': {},
    });
    const result = await api.PATCH({ json: async () => ({ status: 'ACCEPTED', useSharedLocation: true }) }, { params: Promise.resolve({ id: 'b' }) });
    return { status: result.status, accepted };
  }
  assert.deepEqual(await attempt(), { status: 200, accepted: 1 });
  for (const options of [{ status: 'PENDING' }, { riderId: 'other' }, { onlineDeviceId: 'other-device' }, { age: 31_000 }, { expired: true }]) {
    assert.deepEqual(await attempt(options), { status: 409, accepted: 0 });
  }
});
test('acceptance location is checked under the rider lock and cannot replace a newer fix', async () => {
  const location = policy.onlineLocationInput(fix(2000)); const h = reservation(); await h.run(location); assert.equal(h.writes, 1); assert.equal(h.presence.locationAt.getTime(), location.locationAt.getTime());
  const newer = reservation({ newer: true }), captured = newer.presence.locationAt.getTime(); await newer.run(location); assert.equal(newer.writes, 0); assert.equal(newer.presence.locationAt.getTime(), captured);
  await assert.rejects(reservation().run({ ...location, locationAt: new Date(0) }), /fresh/);
});
test('combined acceptance retains online, device subscription, approval, vehicle and active-job gates', async () => {
  for (const options of [{ online: false }, { subscription: false }, { approved: false }, { vehicle: 'MOTORCYCLE' }, { active: 1 }]) await assert.rejects(reservation(options).run(policy.onlineLocationInput(fix())));
});
test('combined acceptance still rejects open-list claims while dispatch is searching or offering', async () => {
  for (const phase of ['SEARCHING', 'OFFERED', 'DONE']) await assert.rejects(reservation({ phase }).run(policy.onlineLocationInput(fix())), /offered/);
  await reservation({ phase: 'OPEN' }).run(policy.onlineLocationInput(fix()));
});

test('only the designated rider can send and reuse its test pin without GPS', async () => {
  const { allowsLocation, isQaRider, sameDispatchGroup, customerGroup } = require('./qa-dispatch.cjs');
  const prefix = 'demo_activity_rider_qa_20261213_v1_';
  const id = prefix + 'car21', customer = prefix + 'reward2';
  const pin = fix(0, { simulatedFor: id });
  assert.equal(isQaRider('car21@qa.invalid'), false);
  assert.equal(isQaRider(customer), false);
  assert.equal(allowsLocation(id, pin), true);
  assert.equal(allowsLocation(prefix + 'car22', pin), false);
  assert.equal(allowsLocation('regular', { simulatedFor: 'regular' }), false);
  assert.equal(allowsLocation('regular', fix()), true);
  assert.equal(customerGroup(id).customerId, customer);
  assert.equal(customerGroup('regular').customerId.not, customer);
  for (const left of [customer, 'real']) for (const right of [id, 'regular'])
    assert.equal(sameDispatchGroup(left, right), (left === customer) === (right === id));
  const h = client();
  h.setPermission('denied');
  h.api.rememberRiderLocation(id, pin);
  assert.equal((await h.api.acceptanceLocation(id)).simulatedFor, id);
  await assert.rejects(h.api.acceptanceLocation('regular'), /blocked/);
  h.api.clearRiderLocation(id);
  await assert.rejects(h.api.acceptanceLocation(id), /blocked/);
});
