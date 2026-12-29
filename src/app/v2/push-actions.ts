'use server'

import { prisma } from '@/lib/prisma'
import { NOTIFICATION_KINDS, type NotificationKind } from '@/lib/push/kinds'
import { sendPush, type StoredSubscription } from '@/lib/push/send'

type Result = { ok: true } | { ok: false; error: string }

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 512

function isEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/** previous는 이 기기가 전에 쓰던 endpoint. 바뀌었으면 지운다. */
export async function savePushSubscription(subscription: StoredSubscription, previous?: string | null): Promise<Result> {
  const { endpoint, p256dh, auth } = subscription ?? {}
  if (!isEndpoint(endpoint) || !isText(p256dh) || !isText(auth)) return { ok: false, error: '구독 정보가 올바르지 않습니다.' }
  try {
    await prisma.pushSubscription.upsert({
      where: { endpoint },
      create: { endpoint, p256dh, auth },
      update: { p256dh, auth },
    })
    if (isEndpoint(previous) && previous !== endpoint) {
      await prisma.pushSubscription.deleteMany({ where: { endpoint: previous } })
    }
    return { ok: true }
  } catch (error) {
    // Prisma 오류 문구에는 endpoint나 키가 섞일 수 있어 남기지 않는다.
    console.error('[push] 구독 저장 실패:', error instanceof Error ? error.name : 'unknown')
    return { ok: false, error: '구독을 저장하지 못했습니다.' }
  }
}

export async function removePushSubscription(endpoint: string): Promise<Result> {
  if (!isEndpoint(endpoint)) return { ok: false, error: '구독 정보가 올바르지 않습니다.' }
  try {
    await prisma.pushSubscription.deleteMany({ where: { endpoint } })
    return { ok: true }
  } catch (error) {
    console.error('[push] 구독 삭제 실패:', error instanceof Error ? error.name : 'unknown')
    return { ok: false, error: '구독을 삭제하지 못했습니다.' }
  }
}

/** 끈 종류만 돌려준다. */
export async function loadDisabledNotifications(): Promise<{ ok: true; off: string[] } | { ok: false }> {
  try {
    const rows = await prisma.notificationSetting.findMany({ where: { enabled: false }, select: { kind: true } })
    return { ok: true, off: rows.map(row => row.kind) }
  } catch (error) {
    console.error('[push] 알림 설정 읽기 실패:', error instanceof Error ? error.name : 'unknown')
    return { ok: false }
  }
}

export async function saveNotificationSetting(kind: NotificationKind, enabled: boolean): Promise<Result> {
  if (!NOTIFICATION_KINDS.includes(kind) || typeof enabled !== 'boolean') {
    return { ok: false, error: '설정이 올바르지 않습니다.' }
  }
  try {
    await prisma.notificationSetting.upsert({ where: { kind }, create: { kind, enabled }, update: { enabled } })
    return { ok: true }
  } catch (error) {
    console.error('[push] 알림 설정 저장 실패:', error instanceof Error ? error.name : 'unknown')
    return { ok: false, error: '저장하지 못했습니다' }
  }
}

/** 부른 기기에만 보낸다. */
export async function sendTestPush(endpoint: string): Promise<Result> {
  if (!isEndpoint(endpoint)) return { ok: false, error: '구독 정보가 올바르지 않습니다.' }
  try {
    const subscription = await prisma.pushSubscription.findUnique({ where: { endpoint } })
    if (!subscription) return { ok: false, error: '서버에 이 기기의 구독이 없습니다. 알림을 껐다가 켜 주세요' }
    const result = await sendPush(subscription, {
      title: '시험 알림',
      body: '알림이 정상으로 도착했습니다',
      url: '/v2/manage/alerts',
      tag: 'test',
    })
    return result.ok ? { ok: true } : { ok: false, error: result.reason }
  } catch (error) {
    console.error('[push] 시험 알림 실패:', error instanceof Error ? error.name : 'unknown')
    return { ok: false, error: '시험 알림을 보내지 못했습니다.' }
  }
}
