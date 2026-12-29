'use client'

import { useEffect, useRef, useState } from 'react'

import type { ViewPlayer } from '@/lib/league/view'

import { DateTag } from '../date-tag'
import { koDateDay } from '../format'
import styles from '../v2.module.css'

const HEIGHT = 132
const TOP = 8
const BOTTOM = 120
const LEFT = 2
const PAD = 10

interface Props {
  dates: string[]
  players: ViewPlayer[]
  scrub: number | null
  onScrub: (index: number | null) => void
  label: string
}

export function LeagueChart({ dates, players, scrub, onScrub, label }: Props) {
  const ref = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(0)
  const last = dates.length - 1

  useEffect(() => {
    const svg = ref.current
    if (!svg) return
    const observer = new ResizeObserver(() => setWidth(svg.clientWidth))
    observer.observe(svg)
    return () => observer.disconnect()
  }, [])

  // 0% 기준선이 늘 보이도록 지수 100을 범위에 넣는다.
  const values = [100, ...players.flatMap(p => p.series.filter((v): v is number => v !== null))]
  const min = Math.min(...values)
  const span = Math.max(...values) - min || 1
  const step = (width - PAD) / Math.max(1, last)
  const x = (i: number) => LEFT + i * step
  const y = (v: number) => BOTTOM - ((v - min) / span) * (BOTTOM - TOP)

  const isLeader = (p: ViewPlayer) => p.rank === 1
  const isBoss = (p: ViewPlayer) => p.kind === 'BOSS'
  // boss, 1위 순으로 위에 그린다.
  const drawn = [...players].sort((a, b) => Number(isBoss(a)) - Number(isBoss(b)) || Number(isLeader(a)) - Number(isLeader(b)))
  const at = scrub ?? last

  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const i = Math.round((e.clientX - box.left - LEFT) / ((box.width - PAD) / Math.max(1, last)))
    onScrub(Math.max(0, Math.min(last, i)))
  }
  const release = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') onScrub(null)
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    onScrub(Math.max(0, Math.min(last, at + (e.key === 'ArrowLeft' ? -1 : 1))))
  }

  return (
    <svg
      ref={ref}
      className={styles.ch}
      role="slider"
      tabIndex={0}
      aria-label="시즌 수익률 그래프"
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={at}
      aria-valuetext={label}
      onPointerDown={move}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={() => onScrub(null)}
      onBlur={() => onScrub(null)}
      onKeyDown={onKeyDown}
    >
      {width > 0 && (
        <>
          <line x1={0} x2={width} y1={y(100)} y2={y(100)} stroke="var(--ln)" />
          {scrub !== null && (
            <>
              <line x1={x(scrub)} x2={x(scrub)} y1={0} y2={HEIGHT} stroke="var(--dim)" />
              <DateTag x={x(scrub)} width={width} text={koDateDay(dates[scrub])} />
            </>
          )}
          {drawn.map(player => {
            const color = isLeader(player) ? 'var(--gold)' : isBoss(player) ? 'var(--ink)' : 'var(--dim)'
            const dot = player.series[at]
            return (
              <g key={player.kind}>
                <polyline
                  fill="none"
                  stroke={color}
                  strokeWidth={isBoss(player) ? 2.4 : 1.4}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={player.series.flatMap((v, i) => (v === null ? [] : [`${x(i)},${y(v)}`])).join(' ')}
                />
                {(isBoss(player) || isLeader(player)) && dot !== null && (
                  <circle cx={x(at)} cy={y(dot)} r={isBoss(player) ? 4 : 3} fill={color} />
                )}
              </g>
            )
          })}
        </>
      )}
    </svg>
  )
}
