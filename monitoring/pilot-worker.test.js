import assert from 'node:assert/strict';
import { test } from 'node:test';
import webPush from 'web-push';
import worker from './pilot-worker.js';

const keys = webPush.generateVAPIDKeys();
const receiver = webPush.generateVAPIDKeys();
const origin = 'https://pilot.example.com';
const env = { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: origin,
  PAIRING_CODE: 'test-pairing-code-'.repeat(3) };
const device = { endpoint: 'https://web.push.apple.com/fixture', keys: {
  p256dh: receiver.publicKey, auth: Buffer.alloc(16, 8).toString('base64url')
} };
const send = (code = env.PAIRING_CODE, push = device, from = origin) => worker.fetch(new Request(origin + '/test-notification', {
  method: 'POST', headers: { origin: from, authorization: 'Bearer ' + code, 'content-type': 'application/json' },
  body: JSON.stringify(push)
}), env);

test('sends a single encrypted, identified test without market data or storage', async context => {
  assert.equal((await worker.fetch(new Request(origin + '/pilot-settings'), {})).status, 503);
  assert.equal((await (await worker.fetch(new Request(origin + '/pilot-settings'), env)).json()).publicKey, keys.publicKey);
  let deliveries = 0;
  const transport = context.mock.method(globalThis, 'fetch', async (target, options) => {
    assert.equal(target, device.endpoint);
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.headers['Content-Encoding'], 'aes128gcm');
    assert.match(options.headers.Authorization, /^vapid /);
    assert(options.body.length > 100);
    deliveries++;
    return new Response(null, { status: 201 });
  });
  assert.equal((await send('bad')).status, 401);
  assert.equal((await send(env.PAIRING_CODE, device, 'https://foreign.example.com')).status, 403);
  assert.equal((await send(env.PAIRING_CODE, { ...device, endpoint: 'https://arbitrary.example.com/push' })).status, 400);
  const response = await send();
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.accepted, true);
  assert.match(payload.receipt, /^[a-f0-9]{8}$/);
  assert.equal(deliveries, 1);

  transport.mock.mockImplementation(async () => new Response(null, {
    status: 302, headers: { Location: 'https://different-host.example.com/' }
  }));
  assert.equal((await send()).status, 502);
  transport.mock.mockImplementation(async () => new Response(null, { status: 410 }));
  assert.equal((await send()).status, 410);
});

test('acknowledges a lock-screen test promptly and sends once after the delay', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const transport = context.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }));
  const background = [];
  const queue = code => worker.fetch(new Request(origin + '/test-notification?mode=background', {
    method: 'POST', headers: { origin, authorization: 'Bearer ' + code, 'content-type': 'application/json' },
    body: JSON.stringify(device)
  }), env, { waitUntil: work => background.push(work) });
  assert.equal((await queue('wrong')).status, 401);
  assert.equal(background.length, 0);
  const response = await queue(env.PAIRING_CODE);
  assert.equal(response.status, 202);
  const receipt = await response.json();
  assert.equal(receipt.scheduled, true);
  assert.equal(receipt.accepted, undefined);
  assert.equal(receipt.delaySeconds, 15);
  assert.match(receipt.receipt, /^[a-f0-9]{8}$/);
  assert.equal(background.length, 1);
  context.mock.timers.tick(14999);
  assert.equal(transport.mock.callCount(), 0);
  context.mock.timers.tick(1);
  await background[0];
  assert.equal(transport.mock.callCount(), 1);
});
