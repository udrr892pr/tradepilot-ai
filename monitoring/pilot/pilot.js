const form = document.getElementById('test-form');
const status = document.getElementById('status');
const send = form.querySelector('button[type="submit"]');
const disable = document.getElementById('disable');
let registration;
let key;

function showReceipt() {
  const code = /^#pilot-test\/([a-f0-9]{8})$/.exec(location.hash)?.[1];
  document.getElementById('receipt').hidden = !code;
  document.getElementById('receipt-code').textContent = code ? code.toUpperCase() : '';
}

async function prepareDevice() {
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (appleMobile && !installed) {
    document.getElementById('install').hidden = false;
    status.textContent = '';
    return;
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    status.textContent = 'This browser does not support push for this page.';
    return;
  }
  try {
    const response = await fetch('./pilot-settings', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error();
    const settings = await response.json();
    key = Uint8Array.from(atob(settings.publicKey.replace(/-/g, '+').replace(/_/g, '/')
      .padEnd(Math.ceil(settings.publicKey.length / 4) * 4, '=')), value => value.charCodeAt(0));
    registration = await navigator.serviceWorker.register('./push-worker.js');
    disable.hidden = !await registration.pushManager.getSubscription();
    form.hidden = false;
    status.textContent = 'Enter the test code. When the test is scheduled, lock your iPhone.';
  } catch {
    status.textContent = 'The pilot is unavailable. Check that the test link is still active.';
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!registration || send.disabled) return;
  const buttons = form.querySelectorAll('button[type="submit"]');
  buttons.forEach(button => { button.disabled = true; });
  try {
    if (await Notification.requestPermission() !== 'granted') {
      throw new Error('Allow notifications for TradePilot Test in your device settings.');
    }
    let subscription = await registration.pushManager.getSubscription();
    const signedWith = subscription?.options?.applicationServerKey;
    if (signedWith && (signedWith.byteLength !== key.length || new Uint8Array(signedWith).some((byte, index) => byte !== key[index]))) {
      if (!await subscription.unsubscribe()) throw new Error('Disable test notifications on this page, then try again.');
      subscription = null;
    }
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    disable.hidden = false;
    const code = form.elements.code.value.trim();
    const background = event.submitter === send;
    const response = await fetch('./test-notification' + (background ? '?mode=background' : ''), {
      method: 'POST',
      headers: { authorization: 'Bearer ' + code, 'content-type': 'application/json' },
      body: JSON.stringify(subscription),
      cache: 'no-store',
      signal: AbortSignal.timeout(12000)
    });
    const result = await response.json();
    if (!response.ok || !(background ? result.scheduled : result.accepted) || !/^[a-f0-9]{8}$/.test(result.receipt)) {
      throw new Error(result.error || 'Could not send the test.');
    }
    form.reset();
    const receipt = result.receipt.toUpperCase();
    status.textContent = background
      ? 'Scheduled for ' + result.delaySeconds + ' seconds. Lock your phone now. Look for receipt ' + receipt + '.'
      : 'Your push service accepted the test. Look for receipt ' + receipt + '.';
    setTimeout(() => buttons.forEach(button => { button.disabled = false; }), 30000);
  } catch (error) {
    status.textContent = error.message || 'Could not send the test.';
    buttons.forEach(button => { button.disabled = false; });
  }
});

disable.addEventListener('click', async () => {
  try {
    const subscription = await registration.pushManager.getSubscription();
    if (subscription && !await subscription.unsubscribe()) throw new Error();
    disable.hidden = true;
    status.textContent = 'Test notifications are disabled on this device.';
  } catch {
    status.textContent = 'Could not remove the subscription. You can turn off notifications in your device settings.';
  }
});

window.addEventListener('hashchange', showReceipt);
showReceipt();
prepareDevice();
