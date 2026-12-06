import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const id = 'rider-fee-test-fixture';
const providerSessionId = 'ps-0123456789abcdef01234567';
const paymentId = 'py-checkout-fixture';

function compile(file) {
  return ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

const policy = {};
vm.runInNewContext(compile('src/lib/payment-policy.ts'), { exports: policy });
const integration = compile('src/lib/rider-fee-xendit.ts');

function checkoutHarness(respond) {
  const exports = {};
  vm.runInNewContext(integration, {
    exports, URL, Buffer, AbortSignal,
    process: { env: { XENDIT_TEST_SECRET_KEY: 'xnd_development_test_fixture' } },
    fetch: respond,
    require(name) {
      if (name === './payment-policy') return policy;
      assert.equal(name, './rider-access');
      return { RiderError: Error };
    },
  });
  return exports;
}

function providerSession(amountCents, fields) {
  return Response.json({
    payment_session_id: providerSessionId, reference_id: id, country: 'PH', currency: 'PHP',
    session_type: 'PAY', mode: 'PAYMENT_LINK', amount: amountCents / 100,
    ...fields,
  });
}

test('checkout offers PHP channels within the payment amount limits', async () => {
  let request;
  const integration = checkoutHarness(async (url, options) => {
    assert.equal(url, 'https://api.xendit.co/sessions');
    request = JSON.parse(options.body);
    return providerSession(Math.round(request.amount * 100), {
      status: 'ACTIVE', payment_link_url: 'https://checkout-staging.xendit.co/session/fixture',
    });
  });
  for (const [amountCents, channels] of [
    [200, ['GCASH', 'PAYMAYA', 'GRABPAY', 'QRPH', 'BPI_DIRECT_DEBIT', 'UBP_DIRECT_DEBIT']],
    [2_000, ['GCASH', 'PAYMAYA', 'GRABPAY', 'QRPH', 'CARDS', 'BPI_DIRECT_DEBIT', 'UBP_DIRECT_DEBIT']],
    [5_000_001, ['GCASH', 'PAYMAYA', 'GRABPAY', 'CARDS', 'BPI_DIRECT_DEBIT', 'UBP_DIRECT_DEBIT']],
  ]) {
    assert.equal((await integration.startRiderFeeTestSession({ id, amountCents }, new Date())).status, 'ACTIVE');
    assert.deepEqual(request.allowed_payment_channels, channels);
  }
});

test('reconciles only successful payments for the matching amount and allowed channel', async () => {
  const amountCents = 2_500;
  let allowedChannels;
  let channel;
  let amount = 25;
  const integration = checkoutHarness(async (url) => {
    if (url.endsWith('/sessions/' + providerSessionId)) {
      return providerSession(amountCents, { status: 'COMPLETED', payment_id: paymentId, allowed_payment_channels: allowedChannels });
    }
    assert.equal(url, 'https://api.xendit.co/v3/payments/' + paymentId);
    return Response.json({ payment_id: paymentId, status: 'SUCCEEDED', country: 'PH', currency: 'PHP', channel_code: channel, request_amount: amount });
  });
  const intent = { id, amountCents, providerSessionId };

  channel = 'GCASH';
  assert.equal((await integration.checkRiderFeeTestSession(intent)).paymentId, paymentId);
  allowedChannels = ['GCASH', 'PAYMAYA', 'GRABPAY', 'QRPH', 'CARDS', 'BPI_DIRECT_DEBIT', 'UBP_DIRECT_DEBIT'];
  for (channel of allowedChannels) {
    assert.equal((await integration.checkRiderFeeTestSession(intent)).paymentId, paymentId);
  }
  channel = 'BPI_ONLINE_BANKING';
  allowedChannels = ['GCASH', channel];
  assert.equal((await integration.checkRiderFeeTestSession(intent)).paymentId, paymentId);
  allowedChannels = ['GCASH'];
  await assert.rejects(integration.checkRiderFeeTestSession(intent), /has not confirmed/);
  channel = 'GCASH';
  amount = 24;
  await assert.rejects(integration.checkRiderFeeTestSession(intent), /has not confirmed/);
});
