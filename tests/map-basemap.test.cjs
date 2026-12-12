const {test} = require("node:test");
const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("node:fs");
const vm = require("node:vm");

function setup(key) {
  let ready = 0;
  const timers = new Map();
  const layers = new Set();
  const events = {};
  const window = {};
  let loaded;
  const context = {
    window, EventTarget, Event, URLSearchParams, exports: {},
    process: {env: {NEXT_PUBLIC_GOOGLE_MAPS_DEMO_KEY: key, NEXT_PUBLIC_GEOAPIFY_API_KEY: "test"}},
    document: { createElement: () => ({style: {}, remove() {}}) },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  };
  window.google = { maps: { Map: class {
    addListener(name, callback) {
      assert.equal(name, "tilesloaded");
      loaded = callback;
      return {remove() { loaded = undefined; }};
    }
  }}};
  const source = fs.readFileSync("src/lib/map-basemap.ts", "utf8");
  vm.runInNewContext(ts.transpile(source, {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS
  }), context);
  const map = {
    getCenter: () => ({lat:16, lng:120}), getZoom: () => 15,
    getContainer: () => ({prepend() {}}),
    on(name, fn) { events[name] = fn; },
    off(name) { delete events[name]; },
    once(name, fn) { events[name] = fn; },
    whenReady(fn) { fn(); },
  };
  context.exports.attachBaseMap({tileLayer(url) {
    assert.match(url, /^https:\/\/maps\.geoapify\.com/);
    return {once() {}, addTo() { layers.add(this); }, remove() { layers.delete(this); }};
  }}, map, undefined, () => ready++);
  return { ready: () => ready, window, layers, timers, events, render: () => loaded() };
}

test("missing key keeps Geoapify and schedules no Google requests", () => {
  const app = setup("");
  assert.equal(app.layers.size, 1);
  assert.equal(app.timers.size, 0);
});

test("Google failure preserves fallback until a successful retry and unload cancels retries", async () => {
  const app = setup("test");
  await Promise.resolve();
  app.render();
  assert.equal(app.ready(), 1);
  assert.equal(app.layers.size, 0);
  app.window.gm_authFailure();
  assert.equal(app.layers.size, 1);
  const [[retry, delay]] = app.timers;
  assert.ok(delay > 890000 && delay <= 900000);
  app.timers.delete(retry);
  retry();
  await Promise.resolve();
  assert.equal(app.layers.size, 1);
  app.render();
  assert.equal(app.layers.size, 0);
  app.window.gm_authFailure();
  app.events.unload();
  assert.equal(app.timers.size, 0);
  assert.equal(app.events["move resize"], undefined);
});

test("stalled Google tiles fall back and remove the camera listener", async () => {
  const app = setup("test");
  await Promise.resolve();
  const [[timeout]] = app.timers;
  timeout();
  assert.equal(app.layers.size, 1);
  assert.equal(app.events["move resize"], undefined);
  app.events.unload();
  assert.equal(app.timers.size, 0);
});
