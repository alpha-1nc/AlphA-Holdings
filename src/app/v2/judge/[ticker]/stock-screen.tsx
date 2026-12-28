'use client'

import { useContext, useLayoutEffect, useState } from 'react'

import { points, price } from '../../format'
import { TitleContext } from '../../title-context'
import styles from '../../v2.module.css'
import { ReasonInput } from './reason-input'

export type Outcome = { score: number | null } | { waiting: string }

export interface DecisionView {
  id: string
  label: string
  date: string
  currency: string
  startLabel: string
  startPrice: number
  priceEstimated: boolean
  closed: boolean
  endPrice: number | null
  score: number | null
  after3m: Outcome | null
  after1y: Outcome | null
  reason: string
}

function Score({ value }: { value: number | null }) {
  if (value === null) return <b className={styles.mu}>시세 없음</b>
  const tone = value > 0 ? styles.up : value < 0 ? styles.dn : styles.mu
  return <b className={`${styles.n} ${tone}`}>{points(value)}</b>
}

function After({ label, outcome }: { label: string; outcome: Outcome }) {
  return (
    <span>
      {label}
      {'waiting' in outcome ? (
        <b className={`${styles.n} ${styles.mu}`}>{outcome.waiting}</b>
      ) : (
        <Score value={outcome.score} />
      )}
    </span>
  )
}

export function StockScreen({ name, decisions, empty }: { name: string; decisions: DecisionView[]; empty: string }) {
  const setTitle = useContext(TitleContext)
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(decisions.slice(0, 1).map(d => d.id)))

  useLayoutEffect(() => {
    setTitle(name)
    return () => setTitle('')
  }, [name, setTitle])

  const toggle = (id: string) =>
    setOpen(prev => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })

  if (decisions.length === 0) return <p className={styles.hint}>{empty}</p>

  const scored = decisions.filter(d => d.score !== null)

  return (
    <div className={styles.pg}>
      <p className={styles.hint}>
        {scored.length > 0
          ? `${scored.length}번 중 ${scored.filter(d => d.score! > 0).length}번이 S&P500보다 나았습니다.`
          : '시세가 없어 S&P500과 견줄 수 없습니다.'}
      </p>
      {decisions.map(d => {
        const expanded = open.has(d.id)
        return (
          <div key={d.id} className={expanded ? styles.open : undefined}>
            <button type="button" className={styles.jr} aria-expanded={expanded} onClick={() => toggle(d.id)}>
              <span>
                {d.label}
                <small>{d.date}</small>
              </span>
              <Score value={d.score} />
            </button>
            <div className={styles.dr} inert={!expanded}>
              <div>
                <div className={styles.fx}>
                  <span>
                    {d.startLabel}
                    <b className={styles.n}>{price(d.startPrice, d.currency)}</b>
                    {d.priceEstimated && <small>분할 보정</small>}
                  </span>
                  <span>
                    {d.closed ? '닫은 날' : '지금'}
                    {d.endPrice === null ? (
                      <b className={styles.mu}>시세 없음</b>
                    ) : (
                      <b className={styles.n}>{price(d.endPrice, d.currency)}</b>
                    )}
                  </span>
                </div>
                {(d.after3m || d.after1y) && (
                  <div className={styles.fx}>
                    {d.after3m && <After label="3개월 뒤" outcome={d.after3m} />}
                    {d.after1y && <After label="1년 뒤" outcome={d.after1y} />}
                  </div>
                )}
                <ReasonInput id={d.id} initial={d.reason} />
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
