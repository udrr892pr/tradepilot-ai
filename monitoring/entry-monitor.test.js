import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import webPush from 'web-push';
import worker, { runMonitor, subscription } from './worker.js';
import { completedUSBars, evaluatePlan, scheduledPlans, shouldNotify } from './entry-monitor.js';
import { classifyEntry } from '../setup-decision.js';

const now = Date.parse('2026-11-30T15:45:00Z');
const source = 'https://example.com/research-fixture';
const setup = {
  name: 'Synthetic Test (TEST)', instrument: 'CALL candidate', source,
  entryLevels: { currency: 'USD', trigger: 100, lastEntry: 105, invalidation: 95, source },
  monitor: {
    id: 'test-20261130', symbol: 'TEST', side: 'CALL', catalystState: 'active',
    startsAt: '2026-11-30T14:30:00Z', endsAt: '2026-11-30T21:00:00Z', minVolumeRatio: 1.25
  }
};
const bar = (datetime, close, volume) => ({ datetime, close, volume });
const response = (...bars) => ({
  meta: { symbol: 'TEST', currency: 'USD', exchange_timezone: 'America/New_York' },
  values: [...bars].reverse()
});
const history = [
  bar('2026-11-23 15:40:00', 98, 90), bar('2026-11-24 15:40:00', 98, 100),
  bar('2026-11-25 15:40:00', 98, 110)
];
const confirmed = [...history, bar('2026-11-30 15:35:00', 101, 130), bar('2026-11-30 15:40:00', 102, 140)];
const [plan] = scheduledPlans({ schema: 1, setups: [setup] });
const evaluate = (bars, clock = now, input = plan) => evaluatePlan(input, completedUSBars(response(...bars), 'TEST', clock), clock)?.state;

test('validates published rules and keeps venue, time and price evidence separate', () => {
  assert.equal(plan.symbol, 'TEST');
  assert.deepEqual(scheduledPlans({ schema: 1, setups: [{ ...setup, source: 'http://example.com' }] }), []);
  assert.deepEqual(scheduledPlans({ schema: 1, setups: [{ ...setup, monitor: { ...setup.monitor, side: 'PUT' } }] }), []);
  assert.deepEqual(scheduledPlans({ schema: 1, setups: [{ ...setup, entryLevels: { ...setup.entryLevels, currency: 'EUR' } }] }), []);
  assert.equal(classifyEntry({ trigger: 98, lastEntry: 95, invalidation: 104 }, 'PUT', 94), 'passed');
});

test('requires consecutive in-range closes and comparable-time volume', () => {
  assert.equal(evaluate(confirmed), 'confirmed');
  assert.equal(evaluate(confirmed.slice(1)), 'watch');
  assert.equal(evaluate([...confirmed.slice(0, -1), bar('2026-11-30 15:40:00', 102, 110)]), 'watch');
  assert.equal(evaluate([...history, bar('2026-11-30 15:30:00', 101, 130), confirmed.at(-1)]), 'watch');
  assert.equal(evaluate(confirmed.slice(0, -1)), 'watch');
  assert.equal(evaluate(confirmed, now + 8 * 60000), undefined);
  assert.equal(evaluate(confirmed, now, { ...plan, catalystState: 'resolved' }), 'resolved');
  assert.equal(evaluate(confirmed, Date.parse('2026-11-30T21:01:00Z')), 'expired');
  assert.equal(evaluate([...confirmed.slice(0, -1), bar('2026-11-30 15:40:00', 107, 140)]), 'passed');
  assert.equal(evaluate([...confirmed.slice(0, -1), bar('2026-11-30 15:40:00', 94, 140)]), 'invalidated');
  assert(!shouldNotify('passed', 'confirmed'));
  assert(!shouldNotify('watch', 'watch'));
  assert(!shouldNotify(null, 'passed'));
});

test('the first Micron price alert observes the published window and uses a fresh five-minute close', () => {
  const published = JSON.parse(readFileSync(new URL('../briefing.json', import.meta.url), 'utf8'));
  const plans = scheduledPlans(published);
  assert.deepEqual(plans.map(entry => [entry.symbol, entry.mode]), [['MU', 'price-zone']]);
  const [micron] = plans;
  const quote = bar('2026-11-30 15:40:00', 655, 100);
  const evaluateBar = (value, clock = now) => evaluatePlan(micron, completedUSBars({
    meta: { symbol: 'MU', currency: 'USD', exchange_timezone: 'America/New_York' }, values: [{ ...quote, close: value }]
  }, 'MU', clock), clock);
  assert.deepEqual(evaluateBar(655), { state: 'in-range', observedAt: now });
  assert.equal(evaluateBar(662).state, 'passed');
  assert.equal(evaluateBar(639).state, 'invalidated');
  assert.equal(evaluateBar(655, now + 8 * 60000), null);
  assert.equal(evaluateBar(655, micron.until + 1).state, 'expired');
  assert(shouldNotify(null, 'in-range'));
});

function sqlite() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  return {
    prepare(sql) {
      const statement = db.prepare(sql);
      const bind = (...args) => ({
        run: async () => ({ meta: { changes: statement.run(...args).changes } }),
        all: async () => ({ results: statement.all(...args) }),
        first: async () => statement.get(...args)
      });
      return { ...bind(), bind };
    },
    batch: async statements => Promise.all(statements.map(statement => statement.run())),
    close: () => db.close()
  };
}

test('pairs a device, emits an encrypted push once, and disables the device', async context => {
  const keys = webPush.generateVAPIDKeys();
  const receiver = webPush.generateVAPIDKeys();
  const DB = sqlite();
  context.after(() => DB.close());
  const env = {
    DB, APP_ORIGIN: 'https://example.com', BRIEFING_URL: source,
    VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey,
    VAPID_SUBJECT: 'mailto:fixture@example.com', PAIRING_CODE: 'fixture-code-'.repeat(4), TWELVE_DATA_KEY: 'test'
  };
  const device = { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/fixture', keys: {
    p256dh: receiver.publicKey, auth: Buffer.alloc(16, 5).toString('base64url')
  } };
  assert(subscription(device));
  assert.equal(subscription({ ...device, endpoint: 'https://push.apple.com.example.org/fixture' }), null);
  const request = (path, method, token = env.PAIRING_CODE, payload = device) => worker.fetch(new Request('https://worker.example.com' + path, {
    method, headers: { origin: env.APP_ORIGIN, authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(payload)
  }), env);
  assert.equal((await request('/subscription', 'POST', 'wrong')).status, 401);
  assert.equal((await request('/subscription', 'DELETE', '', { ...device, oversized: 'x'.repeat(4096) })).status, 400);
  assert.equal((await request('/subscription', 'POST')).status, 200);
  assert.equal((await request('/subscription', 'POST')).status, 200);

  let delivered = 0;
  const edition = { schema: 1, setups: [setup] };
  const mock = context.mock.method(globalThis, 'fetch', async (target, options) => {
    const url = new URL(target);
    if (target === source) return Response.json(edition);
    if (url.hostname === 'api.twelvedata.com') return Response.json(response(...confirmed));
    assert.equal(target, device.endpoint);
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['Content-Encoding'], 'aes128gcm');
    assert.match(options.headers.Authorization, /^vapid /);
    assert(Buffer.isBuffer(options.body));
    delivered++;
    return new Response(null, { status: 201 });
  });
  await runMonitor(env, now);
  await runMonitor(env, now);
  assert.equal(delivered, 1, 'duplicate cron run was quiet');
  assert.equal((await request('/setup/test-20261130', 'GET')).status, 404);
  const record = await DB.prepare('SELECT state, observed_at FROM setup_state WHERE id = ?').bind('test-20261130').first();
  assert.equal(record.state, 'confirmed');
  assert.equal(record.observed_at, now);
  const status = await (await request('/status', 'GET')).json();
  assert.equal(status.eligible, 1);
  assert.equal(status.checkedAt, now);
  const forged = { ...device, keys: { ...device.keys, auth: Buffer.alloc(16, 9).toString('base64url') } };
  assert.equal((await request('/subscription', 'DELETE', '', forged)).status, 200);
  assert.equal((await DB.prepare('SELECT count(*) AS count FROM devices').first()).count, 1);
  assert.equal((await request('/subscription', 'DELETE', '')).status, 200);
  assert.equal((await DB.prepare('SELECT count(*) AS count FROM devices').first()).count, 0);
  edition.setups[0] = { ...setup, monitor: { ...setup.monitor, catalystState: 'resolved' } };
  await runMonitor(env, now + 60000);
  assert.equal((await DB.prepare('SELECT state FROM setup_state WHERE id = ?').bind('test-20261130').first()).state, 'resolved');
  assert.equal(delivered, 1);
  mock.mock.restore();
});
