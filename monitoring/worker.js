import { createHash } from 'node:crypto';
import { completedUSBars, evaluatePlan, isTerminal, scheduledPlans, shouldNotify } from './entry-monitor.js';

import { authorized, deliverPush, subscription } from './push-delivery.js';
export { subscription } from './push-delivery.js';

const day = 86400000;
const labels = {
  'in-range': ['Stock in watch range', 'The latest five-minute close is inside the watch range. Review the entry conditions and broker quote in TradePilot.'],
  confirmed: ['Stock trigger confirmed', 'Two closes inside the entry range with stronger volume. Warrant execution remains unverified.'],
  passed: ['Entry passed', 'The stock moved beyond the planned entry range.'],
  invalidated: ['Setup invalidated', 'The stock closed through the invalidation level.'],
  resolved: ['Original catalyst resolved', 'This setup needs a fresh reason to enter.']
};

function reply(env, data, status = 200) {
  return Response.json(data, { status, headers: {
    'Access-Control-Allow-Origin': env.APP_ORIGIN || 'null',
    'Cache-Control': 'no-store',
    'Vary': 'Origin'
  } });
}

function configured(env) {
  return Boolean(env.DB && env.APP_ORIGIN && env.BRIEFING_URL && env.VAPID_PUBLIC_KEY &&
    env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT && env.PAIRING_CODE?.length >= 32);
}

function deviceId(endpoint) {
  return createHash('sha256').update(endpoint).digest('hex');
}

async function loadJSON(url, options) {
  const response = await fetch(url, { ...options, redirect: 'manual', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('Data source unavailable');
  return response.json();
}

async function readBars(env, plan, now) {
  if (!env.TWELVE_DATA_KEY) return [];
  const query = new URLSearchParams({ symbol: plan.symbol, interval: '5min', timezone: 'UTC',
    outputsize: plan.mode === 'price-zone' ? '8' : '500', apikey: env.TWELVE_DATA_KEY });
  return completedUSBars(await loadJSON('https://api.twelvedata.com/time_series?' + query), plan.symbol, now);
}

async function readSubscription(request) {
  const limit = 4096;
  if (!request.body || Number(request.headers.get('content-length')) > limit) return null;
  const reader = request.body.getReader();
  const body = new Uint8Array(limit);
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (size + value.length > limit) {
      await reader.cancel();
      return null;
    }
    body.set(value, size);
    size += value.length;
  }
  return subscription(JSON.parse(new TextDecoder().decode(body.subarray(0, size))));
}

async function sendOne(env, device, payload, eventKey, now) {
  const id = device.id + ':' + eventKey;
  // Claim before contact with the push provider. A duplicate run cannot resend the same transition.
  const claim = await env.DB.prepare('INSERT OR IGNORE INTO push_delivery VALUES (?, ?)').bind(id, now).run();
  if (!claim.meta.changes) return;
  try {
    const response = await deliverPush(env, JSON.parse(device.subscription), payload, eventKey);
    if (response.status === 404 || response.status === 410) {
      await env.DB.prepare('DELETE FROM devices WHERE id = ?').bind(device.id).run();
    } else if (!response.ok) {
      console.warn('Push provider rejected an alert', response.status);
    }
  } catch {
    console.warn('Could not deliver a push alert');
  }
}

export async function runMonitor(env, now = Date.now()) {
  if (!configured(env)) return;
  const edition = await loadJSON(env.BRIEFING_URL);
  if (edition?.schema !== 1 || !Array.isArray(edition.setups)) throw new Error('Invalid briefing');
  const plans = scheduledPlans(edition);
  const devices = (await env.DB.prepare('SELECT id, subscription FROM devices LIMIT 3').all()).results;
  let eligible = 0;
  let unavailable = 0;
  for (const plan of plans) {
    const previous = await env.DB.prepare('SELECT state, observed_at FROM setup_state WHERE id = ?').bind(plan.id).first();
    if (isTerminal(previous?.state)) continue;
    let bars = [];
    if (plan.catalystState === 'active' && now >= plan.from && now <= plan.until) {
      eligible++;
      try { bars = await readBars(env, plan, now); }
      catch { unavailable++; continue; }
    }
    const next = evaluatePlan(plan, bars, now);
    if (!next) { unavailable++; continue; }
    const stamp = next.observedAt ?? now;
    const write = await env.DB.prepare(`INSERT INTO setup_state VALUES (?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET state = excluded.state, observed_at = excluded.observed_at
      WHERE setup_state.observed_at <= excluded.observed_at
        AND setup_state.state NOT IN ('passed', 'invalidated', 'resolved', 'expired')
        AND (setup_state.state != excluded.state OR setup_state.observed_at < excluded.observed_at)`)
      .bind(plan.id, next.state, stamp).run();
    if (!write.meta.changes || !shouldNotify(previous?.state, next.state)) continue;
    const [title, body] = labels[next.state];
    const eventKey = plan.id + ':' + next.state;
    const payload = { title: plan.symbol + ' · ' + title, body, tag: eventKey, at: stamp,
      path: '#today/idea/' + plan.id };
    await Promise.all(devices.map(device => sendOne(env, device, payload, eventKey, now)));
  }
  await env.DB.prepare('INSERT OR REPLACE INTO checks VALUES (1, ?, ?, ?)').bind(now, eligible, unavailable).run();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM push_delivery WHERE attempted_at < ?').bind(now - 28 * day),
    env.DB.prepare('DELETE FROM setup_state WHERE observed_at < ?').bind(now - 28 * day)
  ]);
}

export default {
  async fetch(request, env) {
    if (request.headers.get('origin') !== env.APP_ORIGIN) return new Response(null, { status: 403 });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
      'Access-Control-Allow-Origin': env.APP_ORIGIN, 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, content-type', 'Vary': 'Origin'
    } });
    const path = new URL(request.url).pathname;
    const ready = configured(env);
    if (path === '/status' && request.method === 'GET') {
      const last = ready && await env.DB.prepare('SELECT checked_at, eligible_count, unavailable_count FROM checks WHERE id = 1').first();
      return reply(env, { ready, publicKey: ready ? env.VAPID_PUBLIC_KEY : null,
        stockFeed: ready && Boolean(env.TWELVE_DATA_KEY), checkedAt: last?.checked_at ?? null,
        eligible: last?.eligible_count ?? 0, unavailable: last?.unavailable_count ?? 0 });
    }
    if (path !== '/subscription' || !['POST', 'DELETE'].includes(request.method)) return reply(env, { error: 'Unavailable' }, 404);
    if (!ready) return reply(env, { error: 'Alerts are unavailable' }, 503);
    if (request.method === 'POST' && !authorized(request, env)) return reply(env, { error: 'Pairing code rejected' }, 401);
    let device;
    try { device = await readSubscription(request); } catch {}
    if (!device) return reply(env, { error: 'Unsupported push service or invalid subscription' }, 400);
    const id = deviceId(device.endpoint);
    if (request.method === 'DELETE') {
      // An enrolled subscription's encryption material proves possession when unpairing.
      await env.DB.prepare('DELETE FROM devices WHERE id = ? AND subscription = ?').bind(id, JSON.stringify(device)).run();
    } else {
      const result = await env.DB.prepare(`INSERT INTO devices SELECT ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM devices WHERE id = ?) OR (SELECT count(*) FROM devices) < 3
        ON CONFLICT (id) DO UPDATE SET subscription = excluded.subscription`)
        .bind(id, JSON.stringify(device), Date.now(), id).run();
      if (!result.meta.changes) return reply(env, { error: 'Device limit reached' }, 409);
    }
    return reply(env, { ok: true });
  },
  async scheduled(_event, env) {
    await runMonitor(env);
  }
};
