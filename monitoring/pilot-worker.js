import { authorized, deliverPush, subscription } from './push-delivery.js';

const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const delaySeconds = 15;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const ready = Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT && env.PAIRING_CODE?.length >= 32);
    if (url.pathname === '/pilot-settings' && request.method === 'GET') {
      return ready ? json({ publicKey: env.VAPID_PUBLIC_KEY }) : json({ error: 'The pilot is not ready.' }, 503);
    }
    if (url.pathname !== '/test-notification' || request.method !== 'POST') return json({ error: 'Unavailable' }, 404);
    if (request.headers.get('origin') !== url.origin) return json({ error: 'Open the test page directly.' }, 403);
    if (!ready) return json({ error: 'The pilot is not ready.' }, 503);
    if (!authorized(request, env)) return json({ error: 'The test code did not match.' }, 401);
    if (Number(request.headers.get('content-length')) > 4096) return json({ error: 'Invalid device subscription.' }, 400);
    const raw = await request.text();
    let device;
    try { if (raw.length <= 4096) device = subscription(JSON.parse(raw)); } catch {}
    if (!device) return json({ error: 'Your browser push service is not supported by this pilot.' }, 400);

    const receipt = crypto.randomUUID().slice(0, 8);
    if (url.searchParams.get('mode') === 'background') {
      ctx.waitUntil(new Promise(resolve => setTimeout(resolve, delaySeconds * 1000)).then(async () => {
        const result = await sendTest(env, device, receipt);
        if (!result.ok) console.warn('Background push test unsuccessful', result.status);
      }));
      return json({ scheduled: true, receipt, delaySeconds }, 202);
    }
    return sendTest(env, device, receipt);
  }
};

async function sendTest(env, device, receipt) {
  try {
    const response = await deliverPush(env, device, {
      title: 'TradePilot test notification',
      body: 'Tap to check your test receipt ' + receipt.toUpperCase() + '.',
      path: '#pilot-test/' + receipt,
      tag: 'tradepilot-push-test',
      at: Date.now()
    }, 'tradepilot-push-test');
    if (response.status === 404 || response.status === 410) {
      return json({ error: 'This push subscription expired. Tap Disable test notifications, then try again.' }, 410);
    }
    if (!response.ok) return json({ error: 'The push provider rejected the test.' }, 502);
    return json({ accepted: true, receipt });
  } catch (error) {
    console.warn('Test push transport failed', error instanceof Error ? error.name : 'unknown');
    return json({ error: 'The push provider did not respond. Try again shortly.' }, 502);
  }
}
