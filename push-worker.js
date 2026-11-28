function ideaPath(value) {
  return typeof value === 'string' && /^(?:#today\/idea\/[a-z0-9][a-z0-9-]{0,63}|#pilot-test\/[a-f0-9]{8})$/.test(value) ? value : '#today';
}

self.addEventListener('push', event => {
  let message;
  try { message = event.data.json(); } catch { return; }
  if (typeof message?.title !== 'string' || typeof message.body !== 'string') return;
  event.waitUntil(self.registration.showNotification(message.title.slice(0, 140), {
    body: message.body.slice(0, 240),
    tag: typeof message.tag === 'string' ? message.tag.slice(0, 100) : 'tradepilot',
    timestamp: Number.isFinite(message.at) ? message.at : Date.now(),
    data: { path: ideaPath(message.path) }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const destination = new URL(ideaPath(event.notification.data?.path), self.registration.scope);
  event.waitUntil((async () => {
    const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = windows.find(client => client.url.startsWith(self.registration.scope));
    if (app) {
      try {
        const target = await app.navigate(destination.href);
        if (target) { await target.focus(); return; }
      } catch {}
    }
    await clients.openWindow(destination.href);
  })());
});
