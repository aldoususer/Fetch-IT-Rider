const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function load(file) {
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function('exports', output)(exports);
  return exports;
}

test('new and existing payout notices stay distinct and both open Earnings', async () => {
  const { riderInbox } = load(require.resolve('../src/lib/rider-inbox.ts'));
  const { isRiderPayoutAlert, riderAlertIdentity } = load(require.resolve('../src/lib/rider-alerts.ts'));
  const db = { customerNotification: { findMany: async ({ where }) => {
    assert.equal(where.customerId, 'rider');
    assert.equal(where.sourceId.startsWith, 'rider:');
    return ['online-payout', 'reward-payout'].map(kind => ({
      id: kind, sourceId: 'rider:' + kind + ':test', bookingId: 'booking', category: 'RIDE',
      status: 'DELIVERED', title: 'Test payout confirmed', body: 'RIDE-123 · ₱10.00 confirmed',
      createdAt: new Date(), readAt: null,
    }));
  } } };
  const alerts = await riderInbox(db, 'rider');
  assert.deepEqual(alerts.map(alert => alert.kind), ['online-payout', 'reward-payout']);
  assert(alerts.every(isRiderPayoutAlert));
  assert(alerts.every(alert => alert.body === '₱10.00 confirmed'));
  assert.notEqual(riderAlertIdentity(alerts[0]), riderAlertIdentity(alerts[1]));
  assert(!isRiderPayoutAlert({ kind: 'offered' }));
});
