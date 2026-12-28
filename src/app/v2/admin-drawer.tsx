'use client'

import { useCallback, useEffect, useRef, useState, useTransition } from 'react'

import type { TickerSearchResult } from '@/app/api/search-ticker/route'
import type { AdminData } from '@/lib/league/admin'

import { addCandidate, loadAdmin, removeCandidate, submitPicks } from './actions'
import { koDate, koDay, koTime, percent } from './format'
import styles from './v2.module.css'

type Key = 'ai' | 'candidates' | 'past' | 'brokers'

export function AdminDrawer({ open }: { open: boolean }) {
  const [data, setData] = useState<AdminData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Key | null>(null)
  const [pending, startLoad] = useTransition()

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
    if (open) reload()
  }, [open, reload])

  const sections: { key: Key; title: string; status: (d: AdminData) => string; body: (d: AdminData) => React.ReactNode }[] = [
    {
      key: 'ai',
      title: 'AI 선수 종목',
      status: d => {
        const count = Object.values(d.ai).filter(Boolean).length
        return count > 0 ? `${count}명 등록` : '없음'
      },
      body: d => <AiPicks ai={d.ai} onSaved={reload} />,
    },
    {
      key: 'candidates',
      title: '후보 종목',
      status: d => (d.candidates.length > 0 ? `${d.candidates.length}개` : '없음'),
      body: d => <Candidates items={d.candidates} onChanged={reload} />,
    },
    {
      key: 'past',
      title: '지난 시즌',
      status: d => (d.past.length > 0 ? `${d.past.length}개` : '없음'),
      body: d => <PastSeasons past={d.past} />,
    },
    {
      key: 'brokers',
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
      body: d => <Brokers brokers={d.brokers} />,
    },
  ]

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
      {sections.map(section => {
        const isOpen = expanded === section.key
        return (
          <div key={section.key} className={`${styles.q} ${isOpen ? styles.open : ''}`}>
            <button
              type="button"
              className={styles.qh}
              aria-expanded={isOpen}
              onClick={() => setExpanded(isOpen ? null : section.key)}
            >
              {section.title}
              <small>{data ? section.status(data) : pending ? '불러오는 중' : ''}</small>
            </button>
            <div className={styles.dr} inert={!isOpen}>
              <div>{data && <div className={styles.qb}>{section.body(data)}</div>}</div>
            </div>
          </div>
        )
      })}
    </aside>
  )
}

type Checked = Awaited<ReturnType<typeof submitPicks>>
const PLAYERS = [
  ['CLAUDE', 'Claude'],
  ['CHATGPT', 'ChatGPT'],
] as const

function AiPicks({ ai, onSaved }: { ai: AdminData['ai']; onSaved: () => void }) {
  const [player, setPlayer] = useState<'CLAUDE' | 'CHATGPT'>('CLAUDE')
  const [text, setText] = useState('')
  const [checked, setChecked] = useState<Checked | null>(null)
  const [message, setMessage] = useState('')
  const [pending, start] = useTransition()
  // 확인 중에 내용을 고치면 늦게 온 결과는 버린다.
  const version = useRef(0)
  const current = ai[player]

  const reset = () => {
    version.current++
    setChecked(null)
    setMessage('')
  }

  const run = (dryRun: boolean) => {
    const sent = version.current
    start(async () => {
      try {
        const result = await submitPicks(player, text, dryRun)
        if (!dryRun && result.ok) {
          setText('')
          setChecked(null)
          setMessage(`저장했습니다. ${koDate(result.effectiveFrom)}부터 적용됩니다.`)
          onSaved()
        } else if (sent === version.current) {
          setChecked(result)
        }
      } catch {
        setMessage('서버에 연결하지 못했습니다. 다시 눌러 주세요.')
      }
    })
  }

  return (
    <>
      <div className={`${styles.seg} ${styles.sf}`}>
        <i style={{ transform: `translateX(${player === 'CLAUDE' ? 0 : 100}%)` }} />
        {PLAYERS.map(([kind, name]) => (
          <button
            key={kind}
            type="button"
            aria-pressed={player === kind}
            disabled={pending}
            onClick={() => {
              setPlayer(kind)
              setText('')
              reset()
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {current ? (
        <>
          <p className={styles.note}>{koDate(current.effectiveFrom)}부터 적용</p>
          <PickList picks={current.picks} />
        </>
      ) : (
        <p className={styles.note}>등록된 종목이 없습니다.</p>
      )}
      <textarea
        className={styles.field}
        rows={5}
        value={text}
        aria-label="붙여 넣는 칸"
        placeholder="티커 | 시장 | 종목명 | 비중"
        onChange={e => {
          setText(e.target.value)
          reset()
        }}
      />
      <div className={styles.actions}>
        <button type="button" className={styles.btn} disabled={pending || !text.trim()} onClick={() => run(true)}>
          확인
        </button>
        {checked?.ok && (
          <button type="button" className={styles.btnMain} disabled={pending} onClick={() => run(false)}>
            저장
          </button>
        )}
      </div>
      <div aria-live="polite">
        {pending && <p className={styles.note}>확인하고 있습니다.</p>}
        {message && <p className={styles.note}>{message}</p>}
        {checked && checked.errors.length > 0 && (
          <ul className={styles.errors}>
            {checked.errors.map(e => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        {checked?.ok && (
          <>
            <p className={styles.note}>{koDate(checked.effectiveFrom)}부터 적용됩니다.</p>
            <PickList picks={checked.picks} />
          </>
        )}
      </div>
    </>
  )
}

function PickList({ picks }: { picks: { ticker: string; name: string; weight: number }[] }) {
  return picks.map(p => (
    <div key={p.ticker} className={styles.it}>
      <span>
        {p.name}
        <small>{p.ticker}</small>
      </span>
      <span className={styles.n}>{Math.round(p.weight * 100)}%</span>
    </div>
  ))
}

function Candidates({ items, onChanged }: { items: AdminData['candidates']; onChanged: () => void }) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; results: TickerSearchResult[]; failed: boolean } | null>(null)
  const [retry, setRetry] = useState(0)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [pending, start] = useTransition()
  const term = query.trim()

  useEffect(() => {
    if (!term) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search-ticker?q=${encodeURIComponent(term)}`, { signal: controller.signal })
        if (!res.ok) throw new Error()
        const body: { results: TickerSearchResult[] } = await res.json()
        setFound({ query: term, results: body.results.filter(r => r.region !== 'JP'), failed: false })
      } catch {
        if (!controller.signal.aborted) setFound({ query: term, results: [], failed: true })
      }
    }, 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [term, retry])

  const act = (run: () => ReturnType<typeof addCandidate>, done: () => void) => {
    setMessage('')
    start(async () => {
      try {
        const result = await run()
        if (!result.ok) return setMessage(result.error)
        done()
        onChanged()
      } catch {
        setMessage('서버에 연결하지 못했습니다.')
      }
    })
  }
  const current = found?.query === term ? found : null

  return (
    <>
      {items.length === 0 && <p className={styles.note}>후보가 없습니다.</p>}
      {items.map(item => (
        <div key={item.id} className={styles.it}>
          <span>
            {item.name}
            <small>
              {koDay(item.addedAt)} 더함 ·{' '}
              <span className={item.change === null ? undefined : item.change < 0 ? styles.dn : styles.up}>
                {item.change === null ? '등락률 없음' : percent(item.change)}
              </span>
            </small>
          </span>
          {confirming === item.id ? (
            <span className={styles.actions}>
              <button
                type="button"
                className={styles.btnMain}
                disabled={pending}
                onClick={() => act(() => removeCandidate(item.id), () => setConfirming(null))}
              >
                정말 빼기
              </button>
              <button type="button" className={styles.btn} onClick={() => setConfirming(null)}>
                취소
              </button>
            </span>
          ) : (
            <button type="button" className={styles.btn} onClick={() => setConfirming(item.id)}>
              빼기
            </button>
          )}
        </div>
      ))}
      <input
        type="search"
        className={styles.field}
        value={query}
        aria-label="더할 종목 찾기"
        placeholder="더할 종목 찾기"
        onChange={e => {
          setQuery(e.target.value)
          setMessage('')
        }}
      />
      <div aria-live="polite">
        {pending && <p className={styles.note}>처리하고 있습니다.</p>}
        {message && <p className={styles.note}>{message}</p>}
      </div>
      {term && !current && <p className={styles.note}>찾고 있습니다.</p>}
      {current?.failed && (
        <>
          <p className={styles.note}>검색 결과를 불러오지 못했습니다.</p>
          <button
            type="button"
            className={styles.btn}
            onClick={() => {
              setFound(null)
              setRetry(n => n + 1)
            }}
          >
            다시 불러오기
          </button>
        </>
      )}
      {current && !current.failed && current.results.length === 0 && <p className={styles.note}>찾은 종목이 없습니다.</p>}
      {current?.results.map(r => (
        <button
          key={`${r.region}-${r.symbol}-${r.exchange}`}
          type="button"
          className={styles.result}
          disabled={pending}
          onClick={() =>
            act(() => addCandidate({ symbol: r.symbol, name: r.name, region: r.region }), () => setQuery(''))
          }
        >
          <span>
            {r.name}
            <small>
              {r.symbol} · {r.exchange}
            </small>
          </span>
          <span className={styles.mu}>더하기</span>
        </button>
      ))}
    </>
  )
}

function PastSeasons({ past }: { past: AdminData['past'] }) {
  if (past.length === 0) return <p className={styles.note}>아직 없음</p>
  return past.map(season => (
    <div key={season.name}>
      <p className={styles.note}>
        {season.name} 시즌 우승 {season.ranking.filter(r => r.rank === 1).map(r => r.name).join(', ')}
      </p>
      {season.ranking.map(r => (
        <div key={r.name} className={styles.it}>
          <span>
            <span className={`${styles.n} ${r.rank === 1 ? styles.g : styles.mu}`}>{r.rank}</span> {r.name}
          </span>
          <span className={styles.n}>{percent(r.ret)}</span>
        </div>
      ))}
    </div>
  ))
}

function Brokers({ brokers }: { brokers: AdminData['brokers'] }) {
  return brokers.map(b => (
    <div key={b.label} className={styles.it}>
      <span>
        {b.label}
        <small>{b.lastOk ? `마지막 성공 ${koTime(b.lastOk)}` : '성공한 기록이 없습니다'}</small>
        {b.expiry && (
          <small>
            키 만료 {b.expiry.date.slice(0, 4)}년 {koDate(b.expiry.date)}
          </small>
        )}
      </span>
      <span className={b.failed ? styles.dn : styles.mu}>{b.failed ? '마지막 시도 실패' : b.lastOk ? '정상' : '기록 없음'}</span>
    </div>
  ))
}
