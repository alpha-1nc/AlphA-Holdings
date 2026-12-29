import webpush from 'web-push'

import { prisma } from '@/lib/prisma'

const TIMEOUT_MS = 10_000
const TTL_SECONDS = 12 * 60 * 60

export interface PushPayload {
  title: string
  body: string
  url: string
  tag: string
}

export type StoredSubscription = { endpoint: string; p256dh: string; auth: string }

/** 빌드에 넣지 않고 실행 중에 읽는다. 하나라도 없으면 null */
export function getVapid() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  const subject = process.env.VAPID_SUBJECT?.trim()
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null
}

/**
 * 구독 하나에 보낸다. 만료된 구독(404/410)은 지운다.
 * 실패 이유에는 endpoint나 키가 들어가지 않는다.
 */
export async function sendPush(
  subscription: StoredSubscription,
  payload: PushPayload,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const vapid = getVapid()
  if (!vapid) return { ok: false, reason: '서버에 알림 키가 없습니다' }

  const { endpoint, p256dh, auth } = subscription
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      webpush.sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(payload), {
        vapidDetails: vapid,
        TTL: TTL_SECONDS,
        timeout: TIMEOUT_MS,
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS)
      }),
    ])
    return { ok: true }
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode
    if (status === 404 || status === 410) {
      await prisma.pushSubscription.deleteMany({ where: { endpoint } }).catch(() => undefined)
      return { ok: false, reason: '만료된 구독입니다. 알림을 껐다가 켜 주세요' }
    }
    if (status) return { ok: false, reason: `알림 서버가 거절했습니다 (${status})` }
    const timedOut = error instanceof Error && /timeout/i.test(error.message)
    return { ok: false, reason: timedOut ? '10초 안에 응답이 없습니다' : '알림 서버에 보내지 못했습니다' }
  } finally {
    clearTimeout(timer)
  }
}
