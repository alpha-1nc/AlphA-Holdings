'use client'

import Link from 'next/link'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import type { AccountKey, TodayAccount } from '@/lib/today/view'

import { koDate, percent } from '../format'
import { Haptic } from '../haptic'
import styles from '../v2.module.css'
import type { LeagueLine } from './league-line'
import { TodayChart } from './today-chart'

const DAY_MS = 24 * 60 * 60 * 1000
const COUNT_MS = 650
const SHOWN = 3

const won = (value: number) => `₩${Math.round(value).toLocaleString('ko-KR')}`

function signedWon(value: number) {
  const rounded = Math.round(value)
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : ''
  return `${sign}${Math.abs(rounded).toLocaleString('ko-KR')}`
}

function tone(value: number) {
  const rounded = Math.round(value)
  return rounded > 0 ? styles.up : rounded < 0 ? styles.dn : styles.mu
}

/** 매매 금액은 천 원 단위의 어림값 */
const about = (value: number) => (Math.round(value / 1000) * 1000 || Math.round(value)).toLocaleString('ko-KR')

/** 처음에는 1이다. restart를 부르면 0에서 1까지 올라간다. */
function useCountUp() {
  const [progress, setProgress] = useState(1)
  const [run, setRun] = useState(0)

  useEffect(() => {
    if (run === 0) return
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const from = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      const p = calm ? 1 : Math.min(1, Math.max(0, (now - from) / COUNT_MS))
      setProgress(1 - (1 - p) ** 4)
      if (p < 1) frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [run])

  const restart = () => {
    setProgress(0)
    setRun(n => n + 1)
  }
  return [progress, restart] as const
}

function AccountSwitch({
  accounts,
  value,
  onChange,
}: {
  accounts: TodayAccount[]
  value: AccountKey
  onChange: (key: AccountKey) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [mark, setMark] = useState<{ width: number; left: number } | null>(null)

  useLayoutEffect(() => {
    const el = box.current!
    const measure = () => {
      const pressed = el.querySelector<HTMLElement>('[aria-pressed="true"]')!.parentElement!
      setMark({ width: pressed.offsetWidth, left: pressed.offsetLeft })
    }
    measure()
    const observer = new ResizeObserver(measure)
    el.querySelectorAll('button').forEach(b => observer.observe(b))
    observer.observe(el)
    return () => observer.disconnect()
  }, [value])

  return (
    <div ref={box} className={`${styles.seg} ${styles.sf} ${styles.acc}`}>
      {mark && <i style={{ width: mark.width, transform: `translateX(${mark.left}px)` }} />}
      {accounts.map(a => (
        <Haptic key={a.key} className={styles.segItem} onPress={() => onChange(a.key)}>
          <button type="button" aria-pressed={a.key === value} onClick={() => onChange(a.key)}>
            {a.label}
          </button>
        </Haptic>
      ))}
    </div>
  )
}

function League({ line }: { line: LeagueLine }) {
  return (
    <Link href="/v2/league" className={`${styles.go} ${styles.sf} ${styles.tap}`}>
      {line.rank !== null && (
        <b className={`${styles.n} ${line.rank === 1 ? styles.g : ''}`}>{line.rank}위</b>
      )}
      <span>{line.text}</span>
      <span className={styles.goEnd}>리그</span>
    </Link>
  )
}

export function TodayScreen({
  accounts,
  today,
  league,
}: {
  accounts: TodayAccount[]
  today: string
  league: LeagueLine
}) {
  const [key, setKey] = useState<AccountKey>('all')
  const [scrub, setScrub] = useState<number | null>(null)
  const [all, setAll] = useState(false)
  const [progress, restart] = useCountUp()

  const account = accounts.find(a => a.key === key) ?? accounts[0]
  if (!account) {
    return (
      <>
        <p className={styles.hint}>아직 기록이 없습니다</p>
        <League line={league} />
      </>
    )
  }

  const select = (next: AccountKey) => {
    if (next === account.key) return
    setKey(next)
    setScrub(null)
    setAll(false)
    restart()
  }

  const { dates, days, order } = account
  const at = scrub ?? days.length - 1
  const day = days[at]
  const date = dates[at]
  const when = scrub !== null ? '그날' : date === today ? '오늘' : koDate(date)
  // 바로 앞 기록이 하루 전이 아니면 무엇과 비교했는지 알려 준다.
  const since = at > 0 && Date.parse(date) - Date.parse(dates[at - 1]) !== DAY_MS ? dates[at - 1] : null
  const onlyOne = days.length === 1
  const firstNote = onlyOne
    ? `${date === today ? '오늘' : koDate(date)} 첫 기록, 변화는 ${date === today ? '내일' : '다음 기록'}부터 나옵니다`
    : null
  const changeText =
    day.change === null
      ? ''
      : `${when} ${signedWon(day.change)}원${day.ratio === null ? '' : ` (${percent(day.ratio * 100)})`}`
  const hasNotes = Math.round(day.bought) > 0 || Math.round(day.sold) > 0 || day.methodChanged || day.connected.length > 0
  const parts = [
    { label: '주가', value: day.price },
    { label: '환율', value: day.fx },
  ]

  return (
    <>
      <div className={styles.lab}>투자금</div>
      <div className={`${styles.big} ${styles.n}`}>{won(scrub === null ? day.total * progress : day.total)}</div>
      {firstNote ? (
        <div className={styles.mu}>{firstNote}</div>
      ) : (
        <div className={`${styles.n} ${tone(day.change ?? 0)}`}>
          {changeText || ' '}
          {changeText && since && <span className={styles.since}>{koDate(since)} 이후</span>}
        </div>
      )}
      <TodayChart
        key={account.key}
        values={days.map(d => d.total)}
        dates={dates}
        scrub={scrub}
        onScrub={setScrub}
        label={[koDate(date), won(day.total), firstNote ?? changeText].filter(Boolean).join(' · ')}
      />
      <AccountSwitch accounts={accounts} value={account.key} onChange={select} />

      {!onlyOne && account.hasUsd && (
        <>
          <div className={styles.lab}>{when} 변화 내역</div>
          <div className={styles.why}>
            {parts.map(part => (
              <div key={part.label}>
                {part.label}
                <b className={`${styles.n} ${day.change === null ? styles.mu : tone(part.value)}`}>
                  {day.change === null ? '—' : signedWon(part.value)}
                </b>
              </div>
            ))}
          </div>
        </>
      )}
      {hasNotes && (
        <div className={styles.notes}>
          {Math.round(day.bought) > 0 && <div className={styles.skip}>산 금액 약 {about(day.bought)}원 제외</div>}
          {Math.round(day.sold) > 0 && <div className={styles.skip}>판 금액 약 {about(day.sold)}원 제외</div>}
          {day.methodChanged && <div className={styles.skip}>기록 방식이 바뀌어 비교하지 않았습니다</div>}
          {day.connected.map(label => (
            <div key={label} className={styles.skip}>
              {label}
              {label === '연금' ? '을' : '를'} 새로 연결해 비교에서 뺐습니다
            </div>
          ))}
        </div>
      )}

      <div className={styles.holdings}>
        {(all ? order : order.slice(0, SHOWN)).map(({ ticker, name }) => {
          const item = day.items[ticker]
          const value = item?.value ?? null
          return (
            <div key={ticker} className={styles.it}>
              <span>
                {name}
                <small className={styles.n}>{value === null ? '없음' : won(value)}</small>
              </span>
              {value !== null && day.change !== null && (
                <b className={`${styles.n} ${tone(item.change)}`}>{signedWon(item.change)}</b>
              )}
            </div>
          )
        })}
        {order.length > SHOWN && (
          <button type="button" className={styles.more} aria-expanded={all} onClick={() => setAll(v => !v)}>
            {all ? '접기' : `${order.length}종목 모두 보기`}
          </button>
        )}
      </div>

      <League line={league} />
    </>
  )
}
