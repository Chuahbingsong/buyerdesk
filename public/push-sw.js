// Push handlers for Buyerdesk. Imported into the Workbox-generated service
// worker via `workbox.importScripts` in vite.config.js (Workbox owns caching).
// Self-contained: runs in the service worker scope, not the app bundle.

self.addEventListener('push', (event) => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = {}
  }
  const title = payload.title || 'Buyerdesk'
  event.waitUntil(
    self.registration.showNotification(title, {
      body: payload.body || '',
      icon: payload.icon || '/pwa-192x192.png',
      badge: '/pwa-64x64.png',
      tag: payload.tag || undefined,
      renotify: Boolean(payload.tag),
      data: { url: payload.url || '/' },
      requireInteraction: payload.requireInteraction ?? false,
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href
  // Store alerts link to MyStore Hub pages: open those in a new window.
  if (new URL(target).origin !== self.location.origin) {
    event.waitUntil(self.clients.openWindow ? self.clients.openWindow(target) : Promise.resolve())
    return
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
          return client.focus().then((c) => ('navigate' in c ? c.navigate(target) : c))
        }
      }
      return self.clients.openWindow ? self.clients.openWindow(target) : undefined
    }),
  )
})
