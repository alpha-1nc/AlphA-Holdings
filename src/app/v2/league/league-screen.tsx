'use client'

import { Fragment, useState } from 'react'

import type { Board, LeagueView, ViewPlayer } from '@/lib/league/view'

import { koDate, percent, points } from '../format'
import styles from '../v2.module.css'
import { LeagueChart } from './league-chart'

export function LeagueScreen({ view }: { view: LeagueView }) {
  if (view.state === 'empty') return <p className={styles.mu}>{view.message}</p>

  if (view.state === 'before' || view.state === 'base') {
    return (
      <>
        <div className={styles.lead}>
          {view.state === 'before' ? (
            <>
              <div className={`${styles.big} ${styles.n}`}>{koDate(view.start)} 시작</div>
              {view.daysLeft > 0 ? (
                <div className={`${styles.big} ${styles.n}`}>{view.daysLeft}일 남았습니다</div>
              ) : (
                <div className={styles.mu}>첫 기록을 기다리고 있습니다</div>
              )}
            </>
          ) : (
            <>
              <div className={`${styles.big} ${styles.n}`}>오늘 시작</div>
              <div className={styles.mu}>첫 순위는 내일 16:30</div>
            </>
          )}
        </div>
        {view.roster.map(player => (
          <div key={player.name} className={styles.it}>
            <span>{player.name}</span>
            <span className={styles.mu}>{player.status}</span>
          </div>
        ))}
      </>
    )
  }

  return <Standings board={view} />
}

function Standings({ board }: { board: Board }) {
  const { title, dates, players } = board
  const boss = players.find(p => p.kind === 'BOSS')
  const [scrub, setScrub] = useState<number | null>(null)

  const value = (player: ViewPlayer, i: number) => {
    const index = player.series[i]
    return index === null ? null : index - 100
  }
  const last = dates.length - 1

  let caption = ''
  let spoken = ''
  /** 훑을 때의 선수별 "이름 수익률". 줄은 선수 사이에서 바뀐다. */
  let parts: string[] = []
  const rival = boss?.rank === 1 ? players.find(p => p !== boss) : players[0]
  if (boss && rival) {
    const gap = Math.abs(value(boss, last)! - value(rival, last)!).toFixed(1)
    caption = boss.rank === 1 ? `2위보다 ${gap}%p 앞섬` : `1위까지 ${gap}%p`
  }
  if (scrub !== null) {
    const best = players
      .filter(p => p !== boss && p.series[scrub] !== null)
      .sort((a, b) => b.series[scrub]! - a.series[scrub]!)[0]
    parts = [boss, best].flatMap(p => {
      const v = p ? value(p, scrub) : null
      return p && v !== null ? [`${p.name} ${percent(v)}`] : []
    })
    caption = parts.join(' · ')
    spoken = [koDate(dates[scrub]), caption].filter(Boolean).join(' · ')
  }

  return (
    <>
      <div className={styles.lab}>{title}</div>
      {boss && (
        <div className={`${styles.big} ${styles.n}`}>
          <span className={boss.rank === 1 ? styles.g : undefined}>{boss.rank}</span>위
        </div>
      )}
      <div className={styles.mu}>
        {parts.length > 0
          ? parts.map((part, i) => (
              <Fragment key={i}>
                {i > 0 && ' '}
                <span className={styles.unit}>
                  {part}
                  {i < parts.length - 1 && ' ·'}
                </span>
              </Fragment>
            ))
          : caption || '\u00a0'}
      </div>
      <LeagueChart dates={dates} players={players} scrub={scrub} onScrub={setScrub} label={spoken || caption} />
      {players.map(player => (
        <Row key={player.kind} player={player} value={value(player, last)!} />
      ))}
    </>
  )
}

function Row({ player, value }: { player: ViewPlayer; value: number }) {
  const [open, setOpen] = useState(false)
  const me = player.kind === 'BOSS'
  const items = player.contributions
  const max = Math.max(...items.map(c => Math.abs(c.value)).slice(0, 6), 0)

  return (
    <div className={`${styles.row} ${me ? `${styles.me} ${styles.sf}` : ''} ${open ? styles.open : ''}`}>
      <button
        type="button"
        className={`${styles.rowb} ${styles.tap}`}
        disabled={items.length === 0}
        aria-expanded={items.length > 0 ? open : undefined}
        onClick={() => setOpen(v => !v)}
      >
        <span className={`${styles.n} ${player.rank === 1 ? styles.g : styles.mu}`}>{player.rank}</span>
        <span className={styles.rowName}>{player.name}</span>
        <span className={styles.mv}>
          {me && player.change ? `${player.change > 0 ? '▲' : '▼'}${Math.abs(player.change)}` : ''}
        </span>
        <span className={`${styles.n} ${styles.rowv}`}>{percent(value)}</span>
      </button>
      <div className={styles.dr} inert={!open}>
        <div>
          {items.map(c => (
            <div key={c.label} className={styles.cb}>
              <span className={styles.cbName}>{c.label}</span>
              <i style={{ width: `${max > 0 ? Math.min(100, (Math.abs(c.value) / max) * 100) : 0}%` }} />
              <span className={styles.n}>{points(c.value)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
