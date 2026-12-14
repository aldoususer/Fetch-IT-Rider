const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('fs');
const code = ts.transpileModule(fs.readFileSync(require.resolve('../src/lib/online-funding.ts'), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const api = {};
new Function('exports', code)(api);
for (const [net, voucher, online, reward] of [
  ['73.00', '60.00', 1300, 6000],
  ['52.45', '0', 5245, 0],
  ['55.00', '60.00', 0, 5500],
  ['73.11', '10.10', 6301, 1010],
  [null, '60', 0, 0],
]) {
  test('net ' + net + ' with voucher ' + voucher + ' preserves one payout', () => {
    assert.deepEqual(api.onlineFunding(net, voucher), { onlineCents: online, rewardCents: reward });
    assert.equal(online + reward, Math.round(Number(net) * 100));
  });
}
