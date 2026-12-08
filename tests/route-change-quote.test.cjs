const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');

function load(file, dependencies) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Buffer, require: id => dependencies[id] ?? require(id) });
  return exports;
}

const cents = amount => Number.isFinite(Number(amount)) && Number(amount) > 0 ? Math.round(Number(amount) * 100) : null;
const fares = load('src/lib/fare-policy.ts', { './payment-policy': { amountInCents: cents } });
const rate = { includedKm: 3.5, perKm: 5, longHaulPerKm: 5, minimumFare: 25 };
const quote = load('src/lib/route-change-quote.ts', {
  './fare-policy': fares, './pricing-defaults': { VEHICLES: { TRICYCLE: rate }, LONG_HAUL_THRESHOLD_KM: 20 },
  './platform-settings': { platformSettings() { throw Error('Passenger fare rates are fixed'); } },
  './session-secret': { sessionSecret: () => 'synthetic test signing key, not used in production' },
});
const booking = {
  id: 'booking', riderId: 'rider', type: 'RIDE', passengers: 1, surgeMultiplier: 1, vehicleClass: 'TRICYCLE',
  distanceKm: 5.5, totalFare: 40, fareBreakdown: {
    pricingVersion: fares.FARE_POLICY_VERSION, baseFare: 25, distanceFare: 10, weightFare: 0, surgeFare: 0,
    minimumAdjustment: 0, transportFare: 35, bookingFee: 5, totalFare: 40,
  },
};
const from = { distanceMeters: 2000, coordinates: [[120.2, 16.1], [120.3, 16.2]] };
const alternate = { distanceMeters: 3000, coordinates: [[120.2, 16.1], [120.26, 16.1], [120.3, 16.2]] };

test('longer and shorter route differences change the distance charge and keep the fee', () => {
  const longer = quote.adjustedRouteFare(booking, 1000, rate);
  assert.equal(longer.distanceKm, 6.5);
  assert.equal(longer.fareBreakdown.totalFare, 45);
  assert.equal(longer.fareBreakdown.bookingFee, 5);
  assert(fares.readFareSnapshot(longer.fareBreakdown, 45));
  const shorter = quote.adjustedRouteFare(booking, -3200, rate);
  assert.equal(shorter.fareBreakdown.totalFare, 30);
  assert.equal(shorter.fareBreakdown.distanceFare, 0);
});

test('the fare floor and included distance can keep the quote unchanged', () => {
  const shortBooking = {...booking, distanceKm: 1, totalFare: 30,
    fareBreakdown: {...booking.fareBreakdown, distanceFare: 0, transportFare: 25, totalFare: 30}};
  const pricing = quote.adjustedRouteFare(shortBooking, 700, rate);
  assert.equal(pricing.fareBreakdown.totalFare, 30);
  assert.equal(pricing.distanceKm, 1.7);
  assert.equal(quote.adjustedRouteFare({...shortBooking, fareBreakdown: null}, 700, rate), null);
});

test('the server quote is bound to both routes and expires', async () => {
  const offer = await quote.quoteRouteChange(booking, 'dropoff', from, alternate, 2000, null, true);
  assert.equal(offer.previousFareCents, 4000);
  assert.equal(offer.fareCents, 4500);
  const signed = quote.readRouteChangeQuote(offer.token, from, alternate);
  assert.equal(signed.bookingId, booking.id);
  assert.equal(signed.riderId, booking.riderId);
  assert.equal(quote.readRouteChangeQuote(offer.token, from, {...alternate, distanceMeters: 10}), null);
  assert.equal(quote.readRouteChangeQuote(offer.token, alternate, alternate), null);
  assert.equal(quote.readRouteChangeQuote(offer.token + 'x', from, alternate), null);
  assert.equal(quote.readRouteChangeQuote(offer.token, from, alternate, signed.expires), null);
});

test('pickup and locked cash can still request routing with the existing fare', async () => {
  const offer = await quote.quoteRouteChange(booking, 'pickup', from, alternate, 2000, null, false);
  assert.equal(offer.fareCents, offer.previousFareCents);
  assert.equal(quote.readRouteChangeQuote(offer.token, from, alternate).fareBreakdown, null);
});
