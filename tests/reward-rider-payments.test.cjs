const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const modules = new Map([
  ['booking-transaction', { bookingTransaction: (db, work) => db.$transaction(work) }],
  ['receipt-email', { scheduleReceiptDelivery() {} }],
]);
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const source = readFileSync(path.join(__dirname, '../src/lib', name + '.ts'), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  new Function('require', 'exports', code)(id => id.startsWith('./') ? load(id.slice(2)) : require(id), exports);
  modules.set(name, exports);
  return exports;
}

const { confirmCashPayment, settleCoveredReward } = load('payments');
const { completionPaymentError } = load('payment-policy');
const { readCashFeeTotals } = load('rider-cash-fees');
const rider = { uid: 'rider-01', name: 'Rider', role: 'RIDER' };
const discounted = { id: 'booking-1', refCode: 'RIDE-1', riderId: rider.uid, customerId: 'customer-01', type: 'RIDE', status: 'IN_TRANSIT', paymentMethod: 'CASH', paymentStatus: 'PENDING', totalFare: 60, rewardStamps: 5, rewardDiscount: 15, customerPaidAt: new Date(), customerPaidAmount: 45, riderReceivedAmount: null, riderReceivedAt: null };
const free = { ...discounted, rewardStamps: 20, rewardDiscount: 60, paymentStatus: 'UNPAID', customerPaidAt: null, customerPaidAmount: null };

function fakeTransaction(initial) {
  let current = initial;
  const events = [];
  const tx = {
    async $queryRaw() {},
    booking: { async findUnique() { return current; }, async update({ data }) { current = { ...current, ...data }; return current; } },
    paymentEvent: { async create({ data }) { events.push(data); } },
  };
  return { tx, db: { $transaction: work => work(tx) }, events, read: () => current };
}

test('the rider cannot confirm the undiscounted amount and matching reduced cash makes the ride payable once', async () => {
  const record = fakeTransaction(discounted);
  await assert.rejects(confirmCashPayment(record.db, discounted.id, rider, '60.00'), { status: 409 });
  const paid = await confirmCashPayment(record.db, discounted.id, rider, '45.00');
  assert.equal(paid.paymentStatus, 'PAID');
  assert.equal(completionPaymentError(paid), null);
  await confirmCashPayment(record.db, discounted.id, rider, '45.00');
  assert.equal(record.events.length, 1);
});

test('a fully covered ride requires no cash and records one covered payment after completion', async () => {
  const record = fakeTransaction(free);
  assert.equal(completionPaymentError(free), null);
  await assert.rejects(confirmCashPayment(record.db, free.id, rider, '60.00'), { status: 409 });
  assert.equal(await settleCoveredReward(record.tx, free, rider, new Date()), false);
  const completed = { ...free, status: 'DELIVERED' };
  assert.equal(await settleCoveredReward(record.tx, completed, rider, new Date()), true);
  assert.equal(await settleCoveredReward(record.tx, record.read(), rider, new Date()), false);
  assert.equal(record.read().paymentStatus, 'PAID');
  assert.equal(record.read().riderReceivedAmount, null);
  assert.equal(record.events[0].action, 'REWARD_COVERED');
});

test('the cash summary keeps rider earnings intact and separates accrued reward credits from cash and fees', async () => {
  const fareBreakdown = { pricingVersion: '2026-11-24', baseFare: 55, distanceFare: 0, weightFare: 0, surgeFare: 0, minimumAdjustment: 0, transportFare: 55, bookingFee: 5, totalFare: 60 };
  const ordinary = { ...discounted, id: 'ordinary-cash-booking', rewardStamps: null, rewardDiscount: 0, customerPaidAmount: 60, riderReceivedAmount: 60, fareBreakdown };
  const jobs = [ordinary, { ...discounted, riderReceivedAmount: 45, fareBreakdown }, { ...free, id: 'reward-covered-booking', fareBreakdown }];
  const db = { booking: { async findMany({ where }) { assert.equal(where.status, 'DELIVERED'); assert.equal(where.paymentStatus, 'PAID'); return jobs; } } };
  assert.deepEqual(await readCashFeeTotals(db, rider.uid), {
    collectedCents: 10500, feeCents: 500, rewardCreditCents: 6500, faresNeedingReview: 0,
    charges: [{ id: ordinary.id, amountCents: 500 }],
  });
});
