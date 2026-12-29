'use client'

import { useEffect, useRef, useState } from 'react'

import { DateTag } from '../date-tag'
import { koDateDay } from '../format'
import styles from '../v2.module.css'

const HEIGHT = 132
const TOP = 18
const BOTTOM = 118
/** 양 끝의 점(반지름 4.5)이 잘리지 않는 좌우 여백 */
const SIDE = 6

interface Props {
  values: number[]
  dates: string[]
  scrub: number | null
  onScrub: (index: number | null) => void
  label: string
}

/** 조작은 리그 그래프(LeagueChart)와 같다. */
export function TodayChart({ values, dates, scrub, onScrub, label }: Props) {
  const ref = useRef<SVGSVGElement>(null)
  const [width, setWidth] = useState(0)
  const last = values.length - 1

  useEffect(() => {
    const svg = ref.current
    if (!svg) return
    const observer = new ResizeObserver(() => setWidth(svg.clientWidth))
    observer.observe(svg)
    return () => observer.disconnect()
  }, [])

  const min = Math.min(...values)
  const span = Math.max(...values) - min || 1
  // 기록이 하루뿐이면 점을 가운데에 둔다.
  const x = (i: number) => (last === 0 ? width / 2 : SIDE + (i * (width - SIDE * 2)) / last)
  const y = (v: number) => BOTTOM - ((v - min) / span) * (BOTTOM - TOP)
  const at = scrub ?? last

  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const i = Math.round((e.clientX - box.left - SIDE) / ((box.width - SIDE * 2) / Math.max(1, last)))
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
      aria-label="투자금 그래프"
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
          {scrub !== null && (
            <>
              <line x1={x(scrub)} x2={x(scrub)} y1={4} y2={HEIGHT - 4} stroke="var(--dim)" />
              <DateTag x={x(scrub)} width={width} text={koDateDay(dates[scrub])} />
            </>
          )}
          <polyline
            fill="none"
            stroke="var(--ink)"
            strokeWidth={2.2}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={values.map((v, i) => `${x(i)},${y(v)}`).join(' ')}
          />
          <circle cx={x(at)} cy={y(values[at])} r={4.5} fill="var(--ink)" />
        </>
      )}
    </svg>
  )
}
