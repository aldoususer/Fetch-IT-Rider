const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

class RateLimitError extends Error {
  constructor(retryAfter) {
    super('Rate limited');
    this.retryAfter = retryAfter;
  }
}

function fixture({ key = 'fake-server-key', role = 'RIDER', upstreamStatus = 200, limit = '9000', limited = false } = {}) {
  const exports = {};
  const quotas = [];
  const requests = [];
  const dependencies = {
    '@/lib/session': { getSession: async () => ({ uid: 'test-rider', role }) },
    '@/lib/rider-access': {
      requireRider: async session => {
        if (session.role !== 'RIDER') throw Error('Rider required');
        return session;
      },
      riderErrorResponse: () => new Response(null, { status: 403 }),
    },
    '@/lib/request-guard': {
      RateLimitError,
      limitRequests: async (...args) => {
        quotas.push(args);
        if (limited) throw new RateLimitError(30);
      },
    },
  };
  const { outputText } = ts.transpileModule(fs.readFileSync('src/app/api/rider/traffic-tile/route.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, {
    exports, require: name => dependencies[name], Response, Headers, AbortSignal,
    process: { env: { TOMTOM_API_KEY: key, TOMTOM_TRAFFIC_DAILY_LIMIT: limit } },
    fetch: async (url, options) => {
      requests.push({ url, options });
      return new Response(upstreamStatus === 200 ? 'fake-png' : 'provider message with fake-server-key', {
        status: upstreamStatus,
        headers: { 'Content-Type': upstreamStatus === 200 ? 'image/png' : 'application/json', 'Cache-Control': 'max-age=180' },
      });
    },
  });
  function get(query = 'z=13&x=6834&y=3725', site = 'same-origin') {
    return exports.GET({
      nextUrl: new URL(`https://rider.test/api/rider/traffic-tile?${query}`),
      headers: new Headers({ 'Sec-Fetch-Site': site }),
      signal: new AbortController().signal,
    });
  }
  return { get, quotas, requests };
}

test('traffic tiles require a Rider session and reject cross-site or invalid tile requests before contacting TomTom', async () => {
  const wrongRole = fixture({ role: 'CUSTOMER' });
  const validRider = fixture();
  assert.equal((await wrongRole.get()).status, 403);
  assert.equal((await validRider.get(undefined, 'cross-site')).status, 403);
  assert.equal((await validRider.get('z=13&x=8192&y=0')).status, 400);
  assert.equal((await validRider.get('z=13&x=123')).status, 400);
  assert.equal((await fixture({ key: '' }).get()).status, 503);
  assert.equal(wrongRole.requests.length + validRider.requests.length, 0);
  assert.equal(validRider.quotas.length, 0);
});

test('the proxy reserves the shared allowance and sends the key upstream in a header only', async () => {
  const { get, quotas, requests } = fixture();
  const response = await get();
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'fake-png');
  assert.equal(response.headers.get('Cache-Control'), 'private, max-age=60');
  assert.deepEqual(quotas[1], ['rider:tomtom-tile-day', 'all-riders', 6000, 86400000]);
  assert.match(requests[0].url, /^https:\/\/api\.tomtom\.com\/maps\/orbis\/traffic\/flow\/raster\/tile\/13\/6834\/3725\?style=light$/);
  assert.equal(requests[0].options.headers['TomTom-Api-Key'], 'fake-server-key');
  assert.equal(requests[0].options.headers['TomTom-Api-Version'], '2');
  assert.equal(response.headers.has('TomTom-Api-Key'), false);
});

test('quota failures make no provider call and upstream errors never expose provider bodies', async () => {
  const limited = fixture({ limited: true });
  const response = await limited.get();
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('Retry-After'), '30');
  assert.equal(limited.requests.length, 0);
  const refused = await fixture({ upstreamStatus: 403 }).get();
  assert.equal(refused.status, 502);
  assert.equal(await refused.text(), '');
});

test('only tiles within 5 km of the stops request live traffic and the display clips them to the stop areas', async () => {
  const exports = {};
  const { outputText } = ts.transpileModule(fs.readFileSync('src/lib/rider-map-renderer.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, { exports, document: { createElement: () => ({ tagName: 'DIV' }), hidden: false }, queueMicrotask, setInterval, clearInterval });
  let traffic;
  let failures = 0;
  const requests = [];
  class TileLayer {
    handlers = {};
    getTileSize() { return { x: 256, y: 256 }; }
    on(name, handle) { this.handlers[name] = handle; return this; }
    addTo() { traffic = this; return this; }
    createTile(coords) { requests.push(coords); return { tagName: 'IMG', style: {} }; }
    remove() {}
  }
  const layer = { on() { return this; }, addTo() { return this; } };
  const stopMap = {
    project(stop) { return { x: stop.lng, y: stop.lat, add: () => ({}) }; },
    unproject() {},
    distance: () => 50,
    createPane: () => ({ style: {} }),
    invalidateSize() {},
    fitBounds() {},
  };
  const leaflet = {
    TileLayer, map: () => stopMap, tileLayer: () => layer,
    divIcon() {}, marker: () => layer, polyline: () => ({ ...layer, setStyle() {} }), latLngBounds() {},
  };
  const riderMap = exports.standardRiderMap({}, leaflet, { lat: 125, lng: 100 }, { lat: 130, lng: 520 }, () => {}, () => { failures++; });
  riderMap.traffic(true);
  try {
    const pickup = traffic.createTile({ x: 0, y: 0, z: 13 }, () => {});
    const dropoff = traffic.createTile({ x: 2, y: 0, z: 13 }, () => {});
    assert.match(pickup.style.clipPath, /M 0 125 a 100 100/);
    assert.match(dropoff.style.clipPath, /M -92 130 a 100 100/);

    const empty = await new Promise(resolve => traffic.createTile({ x: 1, y: 1, z: 13 }, (_, result) => resolve(result)));
    assert.equal(empty.tagName, 'DIV');
    assert.deepEqual(requests.map(({ x, y }) => [x, y]), [[0, 0], [2, 0]]);

    traffic.handlers.loading();
    traffic.handlers.tileload({ tile: empty });
    traffic.handlers.tileerror();
    traffic.handlers.load();
    assert.equal(failures, 1);
  } finally {
    riderMap.traffic(false);
  }
});
