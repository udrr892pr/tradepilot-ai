import webPush from 'web-push';
import { createHash, timingSafeEqual } from 'node:crypto';

const pushHosts = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com']);

export function authorized(request, env) {
  const token = request.headers.get('authorization') || '';
  if (typeof env.PAIRING_CODE !== 'string' || env.PAIRING_CODE.length < 32 || !token.startsWith('Bearer ') || token.length > 150) return false;
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(token.slice(7)), digest(env.PAIRING_CODE));
}

export function subscription(value) {
  if (!value || typeof value.endpoint !== 'string' || value.endpoint.length > 2048) return null;
  let url;
  try { url = new URL(value.endpoint); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.port ||
      (!pushHosts.has(url.hostname) && url.hostname !== 'web.push.apple.com' && !url.hostname.endsWith('.push.apple.com'))) return null;
  const keys = value.keys;
  if (typeof keys?.auth !== 'string' || typeof keys.p256dh !== 'string' ||
      !/^[\w-]{22}$/.test(keys.auth) || !/^[\w-]{87}$/.test(keys.p256dh) ||
      Buffer.from(keys.p256dh, 'base64url')[0] !== 4) return null;
  return { endpoint: url.href, keys: { auth: keys.auth, p256dh: keys.p256dh } };
}

export function deliverPush(env, device, payload, eventKey) {
  const details = webPush.generateRequestDetails(device, JSON.stringify(payload), {
    TTL: 300,
    urgency: 'normal',
    topic: createHash('sha256').update(eventKey).digest('base64url').slice(0, 28),
    vapidDetails: { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY }
  });
  // Workers accepts manual redirects. A redirect response is treated as a failed send.
  return fetch(details.endpoint, {
    method: 'POST', headers: details.headers, body: details.body, redirect: 'manual', signal: AbortSignal.timeout(8000)
  });
}
