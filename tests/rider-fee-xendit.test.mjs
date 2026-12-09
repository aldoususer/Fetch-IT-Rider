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
    process: { env: {
      XENDIT_TEST_SECRET_KEY: 'xnd_development_test_fixture',
      RIDER_FEE_XENDIT_LIVE_SECRET_KEY: 'xnd_production_test_fixture',
    } },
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

test('new Rider checkouts offer only GCash and Maya in both modes', async () => {
  for (const { riderName, host } of [
    { riderName: undefined, host: 'checkout-staging.xendit.co' },
    { riderName: 'Test Rider', host: 'checkout.xendit.co' },
  ]) {
    let request;
    const integration = checkoutHarness(async (url, options) => {
      assert.equal(url, 'https://api.xendit.co/sessions');
      request = JSON.parse(options.body);
      return providerSession(Math.round(request.amount * 100), {
        status: 'ACTIVE', payment_link_url: `https://${host}/session/fixture`,
      });
    });
    for (const amountCents of [100, 2_500, 10_000_000]) {
      assert.equal((await integration.startRiderFeeTestSession({ id, amountCents }, new Date(), riderName)).status, 'ACTIVE');
      assert.deepEqual(request.allowed_payment_channels, ['GCASH', 'PAYMAYA']);
    }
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
  channel = 'PAYMAYA';
  assert.equal((await integration.checkRiderFeeTestSession(intent)).paymentId, paymentId);
  channel = 'GRABPAY';
  allowedChannels = ['GCASH', 'PAYMAYA'];
  await assert.rejects(integration.checkRiderFeeTestSession(intent), /has not confirmed/);

  // A pre-existing checkout still reconciles using its original channel list.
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
