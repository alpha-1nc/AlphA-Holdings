import { removePushSubscription, savePushSubscription } from './push-actions'

/** 이 기기가 마지막으로 서버에 저장한 endpoint */
const ENDPOINT_KEY = 'alphaholdings-push-endpoint'

export type PushState = 'no-key' | 'not-installed' | 'unsupported' | 'denied' | 'off' | 'on'

const storage = {
  get: () => {
    try {
      return localStorage.getItem(ENDPOINT_KEY)
    } catch {
      return null
    }
  },
  set: (endpoint: string | null) => {
    try {
      if (endpoint) localStorage.setItem(ENDPOINT_KEY, endpoint)
      else localStorage.removeItem(ENDPOINT_KEY)
    } catch {
      // 저장이 막혀 있으면 바뀐 구독은 만료될 때 지워진다.
    }
  },
}

function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

const isSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

/** 서비스 워커가 준비되지 않는 환경에서 끝없이 기다리지 않는다. */
async function getRegistration() {
  await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('서비스 워커가 준비되지 않았습니다')), 8000)),
  ])
}

async function currentSubscription() {
  if (!isSupported() || Notification.permission !== 'granted') return null
  return (await getRegistration()).pushManager.getSubscription()
}

async function save(subscription: PushSubscription) {
  const { keys } = subscription.toJSON()
  const result = await savePushSubscription(
    { endpoint: subscription.endpoint, p256dh: keys?.p256dh ?? '', auth: keys?.auth ?? '' },
    storage.get(),
  )
  if (result.ok) storage.set(subscription.endpoint)
  return result
}

/** 앱을 열 때 서비스 워커를 등록하고, 허용된 기기의 구독을 서버와 맞춘다. 허용 요청은 하지 않는다. */
export async function registerAndSync() {
  if (!('serviceWorker' in navigator)) return
  try {
    await navigator.serviceWorker.register('/sw.js', { scope: '/' })
    const subscription = await currentSubscription()
    if (subscription) await save(subscription)
  } catch {
    // 알림만 쓸 수 없고 화면은 그대로 둔다.
  }
}

export async function isPushOn() {
  try {
    return (await currentSubscription()) !== null
  } catch {
    return false
  }
}

async function fetchPublicKey(): Promise<string | null> {
  const response = await fetch('/api/push/public-key', { cache: 'no-store' })
  if (!response.ok) throw new Error('알림 키를 읽지 못했습니다')
  return ((await response.json()) as { publicKey: string | null }).publicKey
}

export async function readPushState(): Promise<{ state: PushState; publicKey: string | null }> {
  const publicKey = await fetchPublicKey()
  const state = async (): Promise<PushState> => {
    if (await isPushOn()) return 'on'
    if (!publicKey) return 'no-key'
    if (!isStandalone()) return 'not-installed'
    if (!isSupported()) return 'unsupported'
    return Notification.permission === 'denied' ? 'denied' : 'off'
  }
  return { state: await state(), publicKey }
}

function toBytes(base64Url: string) {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4)
  const raw = atob((base64Url + padding).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}

/** 누른 순간에 불러야 한다. 허용 요청이 가장 먼저다. */
export async function enablePush(publicKey: string): Promise<PushState> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off'

  const registration = await getRegistration()
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) }))
  const result = await save(subscription)
  if (!result.ok) {
    await subscription.unsubscribe().catch(() => false)
    throw new Error(result.error)
  }
  return 'on'
}

export async function disablePush() {
  const subscription = await currentSubscription()
  if (!subscription) return
  if (!(await subscription.unsubscribe())) throw new Error('기기의 구독을 해지하지 못했습니다')
  storage.set(null)
  // 서버 삭제가 실패해도 기기에는 알림이 오지 않는다. 남은 구독은 다음 발송 때 404·410으로 지워진다.
  await removePushSubscription(subscription.endpoint).catch(() => undefined)
}

export async function currentEndpoint() {
  return (await currentSubscription())?.endpoint ?? null
}
