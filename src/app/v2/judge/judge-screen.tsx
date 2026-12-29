'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { PrefetchKind } from 'next/dist/client/components/router-reducer/router-reducer-types'
import { useLayoutEffect, useRef, useState } from 'react'

import { points } from '../format'
import { Haptic } from '../haptic'
import styles from '../v2.module.css'
import { KINDS, toKind, type KindKey } from './kinds'
import type { Summary } from './summary'

function KindSwitch({ value, onChange }: { value: KindKey; onChange: (key: KindKey) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [mark, setMark] = useState<{ width: number; left: number } | null>(null)

  useLayoutEffect(() => {
    const el = box.current!
    const measure = () => {
      const pressed = el.querySelector<HTMLElement>('[aria-pressed="true"]')!.parentElement!
      setMark({ width: pressed.offsetWidth, left: pressed.offsetLeft })
    }
    measure()
    // 글꼴이 늦게 오거나 폭이 바뀌면 다시 잰다.
    const observer = new ResizeObserver(measure)
    el.querySelectorAll('button').forEach(b => observer.observe(b))
    observer.observe(el)
    return () => observer.disconnect()
  }, [value])

  return (
    <div ref={box} className={`${styles.seg} ${styles.sf}`}>
      {mark && <i style={{ width: mark.width, transform: `translateX(${mark.left}px)` }} />}
      {KINDS.map(k => (
        <Haptic key={k.key} className={styles.segItem} onPress={() => onChange(k.key)}>
          <button type="button" aria-pressed={k.key === value} onClick={() => onChange(k.key)}>
            {k.label}
          </button>
        </Haptic>
      ))}
    </div>
  )
}

export function JudgeScreen({ summary }: { summary: Summary }) {
  const params = useSearchParams()
  const router = useRouter()
  const asked = params.get('year')
  const year = asked && summary.years.includes(asked) ? asked : summary.years[0]
  const kind = toKind(params.get('kind'))
  const query = `?year=${year}&kind=${kind}`

  // 서버를 다시 부르지 않고 주소만 바꾼다.
  const select = (nextYear: string, nextKind: KindKey) =>
    window.history.replaceState(null, '', `?year=${nextYear}&kind=${nextKind}`)

  if (!year) return <p className={styles.hint}>판단한 기록이 없습니다.</p>

  const { count, wins, stocks } = summary.groups[year][kind]
  const ratio = count > 0 ? (wins / count) * 100 : 0

  return (
    <>
      <div className={styles.yrs}>
        {summary.years.map(y => (
          <button key={y} type="button" aria-pressed={y === year} onClick={() => select(y, kind)}>
            {y}
          </button>
        ))}
      </div>
      <div className={styles.lab}>S&amp;P500보다 나았던 판단</div>
      <div className={`${styles.big} ${styles.n}`}>
        {count}번 중 {wins}번
      </div>
      <div className={styles.wl} role="img" aria-label={`나았던 비율 ${Math.round(ratio)}%`}>
        <i style={{ width: `${ratio}%` }} />
      </div>
      <KindSwitch value={kind} onChange={next => select(year, next)} />
      {stocks.length === 0 ? (
        <p className={styles.hint}>{KINDS.find(k => k.key === kind)!.empty}</p>
      ) : (
        <>
          {stocks.map(s => {
            const href = `/v2/judge/${encodeURIComponent(s.ticker)}${query}`
            return (
              <Link
                key={s.ticker}
                href={href}
                className={styles.jr}
                onPointerDown={() => router.prefetch(href, { kind: PrefetchKind.FULL })}
              >
                <span>
                  {s.name}
                  {s.average !== null && (
                    <small>
                      {s.count}번 중 {s.wins}번
                    </small>
                  )}
                </span>
                {s.average === null ? (
                  <b className={styles.mu}>시세 없음</b>
                ) : (
                  <b className={`${styles.n} ${s.average > 0 ? styles.up : s.average < 0 ? styles.dn : styles.mu}`}>
                    {points(s.average)}
                  </b>
                )}
                <svg viewBox="0 0 24 24" aria-hidden>
                  <path d="M9 5l7 7-7 7" />
                </svg>
              </Link>
            )
          })}
          <p className={`${styles.hint} ${styles.foot}`}>
            오른쪽 숫자는 판단 한 번이 S&amp;P500보다 평균 얼마나 나았는지입니다.
          </p>
        </>
      )}
    </>
  )
}
