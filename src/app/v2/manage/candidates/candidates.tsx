'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { createPortal } from 'react-dom'

import type { TickerSearchResult } from '@/app/api/search-ticker/route'
import type { AdminData } from '@/lib/league/admin'
import { normalizeTicker } from '@/lib/market/market-date'

import { addCandidate, removeCandidate, restoreCandidate } from '../../actions'
import { koDay, percent } from '../../format'
import styles from '../../v2.module.css'

type Item = AdminData['candidates'][number]

export function Candidates({ items }: { items: Item[] }) {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; results: TickerSearchResult[]; failed: boolean } | null>(null)
  const [retry, setRetry] = useState(0)
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [toast, setToast] = useState<{ id: string; name: string; on: boolean } | null>(null)
  const [message, setMessage] = useState('')
  const [adding, startAdd] = useTransition()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const term = query.trim()
  const visible = items.filter(item => !hidden.has(item.id))
  const added = new Set(visible.map(item => item.ticker))

  useEffect(() => () => clearTimeout(timer.current), [])

  useEffect(() => {
    if (!term) return
    const controller = new AbortController()
    const delay = setTimeout(async () => {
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
      clearTimeout(delay)
      controller.abort()
    }
  }, [term, retry])

  const hide = (id: string, hide: boolean) =>
    setHidden(prev => {
      const next = new Set(prev)
      if (hide) next.add(id)
      else next.delete(id)
      return next
    })

  const dismiss = () => {
    clearTimeout(timer.current)
    setToast(t => t && { ...t, on: false })
  }

  const call = async (run: () => ReturnType<typeof addCandidate>) => {
    setMessage('')
    try {
      const result = await run()
      if (!result.ok) setMessage(result.error)
      return result.ok
    } catch {
      setMessage('서버에 연결하지 못했습니다.')
      return false
    }
  }

  const add = (r: TickerSearchResult) =>
    startAdd(async () => {
      if (!(await call(() => addCandidate({ symbol: r.symbol, name: r.name, region: r.region })))) return
      // 삭제했던 종목은 같은 id로 돌아온다.
      setHidden(new Set())
      dismiss()
      setQuery('')
    })

  // 확인 없이 바로 지우고, 5초 동안 되돌릴 수 있게 한다.
  const remove = async (item: Item) => {
    hide(item.id, true)
    clearTimeout(timer.current)
    setToast({ id: item.id, name: item.name, on: true })
    timer.current = setTimeout(dismiss, 5000)
    if (!(await call(() => removeCandidate(item.id)))) {
      hide(item.id, false)
      dismiss()
    }
  }

  const undo = (id: string) => {
    dismiss()
    hide(id, false)
    void call(() => restoreCandidate(id))
  }

  const current = found?.query === term ? found : null

  return (
    <div className={styles.pg}>
      <input
        type="search"
        name="ticker-search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className={styles.find}
        value={query}
        aria-label="종목 찾기"
        placeholder="종목 이름이나 티커"
        onChange={e => {
          setQuery(e.target.value)
          setMessage('')
        }}
      />
      <div aria-live="polite">{message && <p className={styles.note}>{message}</p>}</div>
      <div className={styles.list}>
        {!term && visible.length === 0 && <p className={styles.hint}>후보가 없습니다.</p>}
        {!term &&
          visible.map(item => (
            <div key={item.id} className={styles.pk}>
              <span>
                {item.name}
                <small>{koDay(item.addedAt)}에 추가</small>
              </span>
              <span className={styles.ri}>
                {item.change !== null && (
                  <b className={`${styles.n} ${item.change < 0 ? styles.dn : styles.up}`}>{percent(item.change)}</b>
                )}
                <button type="button" className={styles.del} aria-label={`${item.name} 삭제`} onClick={() => remove(item)}>
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d="M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7" />
                  </svg>
                </button>
              </span>
            </div>
          ))}
        {term && !current && <p className={styles.hint}>찾고 있습니다.</p>}
        {term && current?.failed && (
          <>
            <p className={styles.hint}>검색 결과를 불러오지 못했습니다.</p>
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
        {term && current && !current.failed && current.results.length === 0 && (
          <p className={styles.hint}>찾은 종목이 없습니다.</p>
        )}
        {term &&
          current?.results.map(r => {
            const exists = added.has(normalizeTicker(r.symbol.toUpperCase()))
            return (
              <button
                key={`${r.region}-${r.symbol}-${r.exchange}`}
                type="button"
                className={styles.result}
                disabled={exists || adding}
                onClick={() => add(r)}
              >
                <span>
                  {r.name}
                  <small>{normalizeTicker(r.symbol)}</small>
                </span>
                <span className={styles.mu}>{exists ? '추가됨' : '추가'}</span>
              </button>
            )
          })}
      </div>
      {toast &&
        createPortal(
          <div className={`${styles.toast} ${toast.on ? '' : styles.toastOff}`} role="status" inert={!toast.on}>
            <span>{toast.name} 삭제됨</span>
            <button type="button" onClick={() => undo(toast.id)}>
              되돌리기
            </button>
          </div>,
          document.querySelector('[data-v2-frame]')!,
        )}
    </div>
  )
}
