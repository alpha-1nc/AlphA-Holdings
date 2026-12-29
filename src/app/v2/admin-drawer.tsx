'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState, useTransition } from 'react'

import type { AdminData } from '@/lib/league/admin'

import { loadAdmin } from './actions'
import { isPushOn } from './push-client'
import styles from './v2.module.css'

/** status는 서버 자료로, deviceStatus는 이 기기의 상태로 정한다. */
export const MANAGE_PAGES: {
  href: string
  title: string
  status?: (d: AdminData) => string
  deviceStatus?: (pushOn: boolean) => string
}[] = [
  {
    href: '/v2/manage/picks',
    title: 'AI 선수 종목',
    status: d => {
      const { registered, review } = d.ai
      if (review > 0) return `점검 필요 ${review}명`
      return registered > 0 ? `${registered}명 등록` : '없음'
    },
  },
  {
    href: '/v2/manage/candidates',
    title: '후보 종목',
    status: d => (d.candidates.length > 0 ? `${d.candidates.length}개` : '없음'),
  },
  {
    href: '/v2/manage/seasons',
    title: '지난 시즌',
    status: d => (d.past.length > 0 ? `${d.past.length}개` : '없음'),
  },
  {
    href: '/v2/manage/brokers',
    title: '증권사 연결',
    status: d => {
      const soon = d.brokers
        .filter(b => b.expiry?.soon)
        .sort((a, b) => a.expiry!.daysLeft - b.expiry!.daysLeft)[0]
      const state = d.brokers.some(b => b.failed) ? '실패' : d.brokers.some(b => !b.lastOk) ? '기록 없음' : '정상'
      if (!soon) return state
      const days = soon.expiry!.daysLeft
      const warning = days < 0 ? '키 만료됨' : days === 0 ? '키 오늘 만료' : `키 만료 ${days}일 전`
      return state === '정상' ? warning : `${state} · ${warning}`
    },
  },
  {
    href: '/v2/manage/alerts',
    title: '알림',
    deviceStatus: pushOn => (pushOn ? '켜짐' : '꺼짐'),
  },
]

export function AdminDrawer({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const [data, setData] = useState<AdminData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startLoad] = useTransition()
  const [pushOn, setPushOn] = useState<boolean | null>(null)

  const reload = useCallback(() => {
    startLoad(async () => {
      try {
        const result = await loadAdmin()
        if (result.ok) setData(result.data)
        setError(result.ok ? null : result.error)
      } catch {
        setError('서버에 연결하지 못했습니다.')
      }
    })
  }, [])

  // 열 때마다 새로 읽는다.
  useEffect(() => {
    if (!open) return
    reload()
    void isPushOn().then(setPushOn)
  }, [open, reload])

  return (
    <aside id="v2-drawer" className={styles.drawer} aria-label="관리 메뉴" inert={!open}>
      {error && (
        <div role="alert">
          <p className={styles.note}>불러오지 못했습니다: {error}</p>
          <button type="button" className={styles.btn} disabled={pending} onClick={reload}>
            다시 불러오기
          </button>
        </div>
      )}
      {MANAGE_PAGES.map(page => (
        <div key={page.href} className={styles.q}>
          <Link href={page.href} prefetch={open} className={styles.qh} onClick={onNavigate}>
            {page.title}
            <small>
              {page.deviceStatus
                ? pushOn === null
                  ? ''
                  : page.deviceStatus(pushOn)
                : data
                  ? page.status?.(data)
                  : pending
                    ? '불러오는 중'
                    : ''}
            </small>
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M9 5l7 7-7 7" />
            </svg>
          </Link>
        </div>
      ))}
      <Link href="/old" className={styles.oldApp} onClick={onNavigate}>
        이전 앱
      </Link>
    </aside>
  )
}
