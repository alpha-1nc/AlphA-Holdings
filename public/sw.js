// 앱 알림만 처리한다. fetch를 가로채거나 화면을 저장하지 않는다.

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', event => {
  // 예전 빌드가 남긴 캐시를 모두 지운다.
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.map(key => caches.delete(key)))
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('push', event => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = {}
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || 'AlphA Holdings', {
      body: payload.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: payload.tag,
      data: { url: payload.url },
    }),
  )
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const target = new URL(event.notification.data?.url || '/v2/today', self.location.origin)
  if (target.origin !== self.location.origin) return
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const client = windows.find(w => new URL(w.url).origin === self.location.origin)
      if (client) {
        try {
          await client.focus()
          await client.navigate(target.href)
          return
        } catch {
          // 옮길 수 없는 창이면 새로 연다.
        }
      }
      await self.clients.openWindow(target.href)
    })(),
  )
})
