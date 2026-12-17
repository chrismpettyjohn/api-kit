/*
 * @ex-operato/api-kit service worker: shows Web Push notifications and opens the app when one is tapped.
 * Copy it to your web app's public folder as /sw.js (or `importScripts` it from your own).
 * It does no caching and has no fetch handler, so new deploys load straight away.
 *
 * Optional: set self.API_KIT_ICON / self.API_KIT_BADGE before importScripts to change the icons
 * (defaults /icon-192.png and /badge-96.png).
 */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {body: event.data ? event.data.text() : ''};
  }
  const title = data.title || 'New notification';
  const show = self.registration.showNotification(title, {
    body: data.body || '',
    tag: data.id,
    data: {url: data.url || '/notifications'},
    icon: self.API_KIT_ICON || '/icon-192.png',
    badge: self.API_KIT_BADGE || '/badge-96.png',
    timestamp: Date.now(),
  });
  const badge =
    typeof data.unread === 'number' && self.navigator.setAppBadge
      ? (data.unread > 0 ? self.navigator.setAppBadge(data.unread) : self.navigator.clearAppBadge()).catch(() => {})
      : Promise.resolve();
  event.waitUntil(Promise.all([show, badge]));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
      const open = windows.find(w => new URL(w.url).origin === url.origin);
      if (open) {
        await open.focus();
        open.postMessage({type: 'navigate', url: url.pathname + url.search + url.hash});
        return;
      }
      await self.clients.openWindow(url.href);
    })(),
  );
});

/** A renewed subscription is re-sent by the page (`syncPush`) next time the app opens. */
self.addEventListener('pushsubscriptionchange', () => {});
