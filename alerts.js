import { monitorOrigin } from './monitor-config.js';

const panel = document.getElementById('alert-settings');
const form = document.getElementById('alert-device');
const state = document.getElementById('alert-state');
const marker = 'tradepilot-alert-device-v1';
let readiness;
let running = false;
let registration;
let busy = false;

export async function monitorDecision(id) {
  if (!monitorOrigin || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id || '')) return null;
  try {
    const response = await fetch(monitorOrigin + '/setup/' + id, {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000)
    });
    return response.ok ? await response.json() : null;
  } catch { return null; }
}

function paired(value) {
  try {
    if (value === undefined) return localStorage.getItem(marker) === monitorOrigin;
    if (value) localStorage.setItem(marker, monitorOrigin);
    else localStorage.removeItem(marker);
  } catch {}
  return false;
}

function showControls(active, enabled) {
  form.hidden = !active;
  for (const button of form.querySelectorAll('button')) button.disabled = busy;
  form.querySelector('[data-pair]').disabled = !enabled || busy;
  form.querySelector('[data-remove]').disabled = busy || !paired();
}

async function getStatus() {
  if (!monitorOrigin) {
    state.textContent = 'Push alerts are off. This app currently uses on-demand checks.';
    return;
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    state.textContent = 'Open TradePilot from your iPhone Home Screen to use browser push.';
    return;
  }
  try {
    registration = await navigator.serviceWorker.getRegistration('./push-worker.js');
    const result = await fetch(monitorOrigin + '/status', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!result.ok) throw new Error('Setup unavailable');
    readiness = await result.json();
    running = readiness.ready && readiness.stockFeed && Number.isFinite(readiness.checkedAt) &&
      Date.now() - readiness.checkedAt >= -60000 && Date.now() - readiness.checkedAt <= 20 * 60000;
    if (!running && !paired()) {
      state.textContent = 'The monitor or stock feed is not ready for alerts.';
      return;
    }
    registration ??= await navigator.serviceWorker.register('./push-worker.js');
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription && registration.active) paired(false);
    state.textContent = !running ? 'The monitor has no recent successful check.' : paired() && subscription ?
      'This device is registered for monitored setup alerts.' : 'Register this device for monitored setup alerts.';
    if (running && !readiness.eligible) state.textContent += ' No setup was in its monitoring window at the last check.';
    else if (running && readiness.eligible === readiness.unavailable) state.textContent += ' Fresh stock data was unavailable at the last check.';
    showControls(true, running);
  } catch {
    running = false;
    state.textContent = 'The alert service is unavailable.';
    showControls(Boolean(registration && paired()), false);
  }
}

panel.addEventListener('toggle', () => {
  if (panel.open && !busy) getStatus();
});

function base64Key(key) {
  return Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(key.length / 4) * 4, '=')),
    character => character.charCodeAt(0));
}

async function saveSubscription(method, code, subscription) {
  const response = await fetch(monitorOrigin + '/subscription', {
    method, headers: { authorization: 'Bearer ' + code, 'content-type': 'application/json' },
    body: JSON.stringify(subscription), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000)
  });
  if (response.status === 401) throw new Error('Pairing code rejected.');
  if (!response.ok) throw new Error('The alert service could not save this change.');
}

async function changeDevice(remove) {
  if (!registration || busy || (!remove && !running)) return;
  const code = form.elements.code.value.trim();
  if (!remove && !code) { form.elements.code.reportValidity(); return; }
  busy = true;
  showControls(true, true);
  let created;
  try {
    if (!remove && await Notification.requestPermission() !== 'granted') {
      throw new Error('Allow notifications for TradePilot on this device first.');
    }
    let subscription = await registration.pushManager.getSubscription();
    if (!remove && !subscription) {
      subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64Key(readiness.publicKey) });
      created = subscription;
    }
    if (subscription) {
      if (remove) {
        const removed = await subscription.unsubscribe();
        if (!removed && await registration.pushManager.getSubscription()) throw new Error('This device could not disable notifications.');
        if (code) await saveSubscription('DELETE', code, subscription).catch(() => {});
      } else await saveSubscription('POST', code, subscription);
    }
    paired(!remove);
    form.reset();
    state.textContent = remove ? 'Alerts are disabled on this device.' : 'This device is registered for monitored setup alerts.';
  } catch (error) {
    if (created) await created.unsubscribe().catch(() => {});
    state.textContent = error.message || 'Could not update alerts on this device.';
  } finally {
    busy = false;
    showControls(true, running);
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  changeDevice(false);
});
form.querySelector('[data-remove]').addEventListener('click', () => changeDevice(true));
