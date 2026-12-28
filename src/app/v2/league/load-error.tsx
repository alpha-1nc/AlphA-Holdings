'use client'

import { useRouter } from 'next/navigation'
import { useTransition } from 'react'

import styles from '../v2.module.css'

export function LoadError({ reason }: { reason: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()

  return (
    <div role="alert">
      <p>리그를 불러오지 못했습니다.</p>
      <p className={styles.note}>{reason}</p>
      <button type="button" className={styles.btnMain} disabled={pending} onClick={() => start(() => router.refresh())}>
        다시 불러오기
      </button>
    </div>
  )
}
