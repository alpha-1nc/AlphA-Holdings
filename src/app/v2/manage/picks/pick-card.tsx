'use client'

import { useEffect, useRef, useState } from 'react'

import type { AiCard } from '@/lib/league/ai-cards'

import { renamePlayer, submitPicks } from '../../actions'
import { koDate } from '../../format'
import styles from '../../v2.module.css'
import { NameForm } from './name-form'

type Row = NonNullable<AiCard['current']>[number]

export function PickCard({ card, onRemove }: { card: AiCard; onRemove: () => void }) {
  const { kind, name, current, window: period, needsReview, keptOn, question } = card
  const closed =
    period.state !== 'closed'
      ? null
      : period.next
        ? `${koDate(period.next)}부터 바꿀 수 있습니다`
        : '이번 시즌은 더 바꿀 수 없습니다'
  const applyNote =
    period.state === 'open' && !period.preSeason ? `저장하면 ${koDate(period.start)}부터 적용됩니다` : null
  const [draft, setDraft] = useState<{ text: string; keep: boolean; picks: Row[]; warnings: string[] } | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [busy, setBusy] = useState<'check' | 'save' | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [notice, setNotice] = useState('')
  const [copied, setCopied] = useState(false)
  // 클립보드를 읽을 수 없을 때만 직접 붙여 넣는 칸을 연다.
  const [manual, setManual] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  const clear = () => {
    setErrors([])
    setNotice('')
  }

  const submit = async (text: string, dryRun: boolean) => {
    clear()
    setBusy(dryRun ? 'check' : 'save')
    try {
      const result = await submitPicks(kind, text, dryRun)
      if (!result.ok) return setErrors(result.errors)
      setDraft(dryRun ? { text, keep: result.keep, picks: result.picks, warnings: result.warnings } : null)
      setManual(null)
    } catch {
      setNotice('서버에 연결하지 못했습니다. 다시 눌러 주세요.')
    } finally {
      setBusy(null)
    }
  }

  const copy = async () => {
    clear()
    try {
      await navigator.clipboard.writeText(question)
    } catch {
      return setNotice('복사하지 못했습니다.')
    }
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1600)
  }

  const openManual = () => setManual(text => text ?? '')

  const paste = () => {
    clear()
    // iOS는 누른 순간에 불러야 클립보드를 읽게 해 준다.
    let read: Promise<string>
    try {
      read = navigator.clipboard.readText()
    } catch {
      return openManual()
    }
    read.then(text => (text.trim() ? submit(text, true) : setNotice('복사한 답변이 없습니다')), openManual)
  }

  const rows = draft && !draft.keep ? draft.picks : current

  const rename = async (next: string) => {
    const result = await renamePlayer(kind, next)
    if (!result.ok) return result.error
    setRenaming(false)
    return null
  }

  return (
    <section
      className={`${styles.card} ${styles.sf}`}
      data-unsaved={draft !== null || manual?.trim() ? '' : undefined}
    >
      <h2>
        <span className={styles.who}>
          {name}
          {needsReview && <small>점검 필요</small>}
        </span>
        <small>{draft ? '저장 전' : current ? `${current.length}종목` : '아직 없음'}</small>
      </h2>
      {keptOn && <p className={styles.note}>{koDate(keptOn)} 점검, 유지</p>}
      {draft?.keep && <p className={styles.note}>이번 분기는 그대로 유지합니다</p>}
      {rows && (
        <div className={styles.list}>
          {rows.map(r => (
            <div key={r.ticker} className={styles.pk}>
              <span>
                {r.name}
                <small>{r.ticker}</small>
              </span>
              <b className={styles.n}>{Math.round(r.weight * 100)}%</b>
            </div>
          ))}
        </div>
      )}
      {draft?.warnings.map(w => (
        <div key={w} className={styles.skip}>
          {w}
        </div>
      ))}
      {draft ? (
        <div className={styles.two}>
          <button
            type="button"
            className={styles.bt}
            disabled={busy !== null}
            onClick={() => {
              setDraft(null)
              clear()
            }}
          >
            취소
          </button>
          <button
            type="button"
            className={`${styles.bt} ${styles.pri}`}
            disabled={busy !== null}
            onClick={() => submit(draft.text, false)}
          >
            {busy === 'save' ? '저장하는 중' : '저장'}
          </button>
        </div>
      ) : closed ? (
        <p className={styles.note}>{closed}</p>
      ) : (
        <>
          {applyNote && <p className={styles.note}>{applyNote}</p>}
          <div className={styles.two}>
            <button type="button" className={styles.bt} onClick={copy}>
              {copied ? '복사했습니다' : '질문 복사'}
            </button>
            <button type="button" className={`${styles.bt} ${styles.pri}`} disabled={busy !== null} onClick={paste}>
              {busy === 'check' ? '확인하는 중' : '답변 붙여넣기'}
            </button>
          </div>
          {manual !== null && (
            <>
              <textarea
                className={styles.field}
                rows={5}
                value={manual}
                aria-label="붙여 넣는 칸"
                placeholder="답변을 붙여 넣으세요"
                onChange={e => setManual(e.target.value)}
              />
              <button
                type="button"
                className={`${styles.bt} ${styles.wide}`}
                disabled={busy !== null || !manual.trim()}
                onClick={() => submit(manual, true)}
              >
                확인
              </button>
            </>
          )}
        </>
      )}
      <div aria-live="polite">
        {notice && <p className={styles.note}>{notice}</p>}
        {errors.length > 0 && (
          <ul className={styles.errors}>
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        )}
      </div>
      {renaming ? (
        <NameForm initial={name} submitLabel="저장" onSubmit={rename} onCancel={() => setRenaming(false)} />
      ) : (
        <div className={styles.manage}>
          <button type="button" aria-label={`${name} 이름 수정`} onClick={() => setRenaming(true)}>
            이름 수정
          </button>
          <button type="button" aria-label={`${name} 삭제`} disabled={busy !== null} onClick={onRemove}>
            삭제
          </button>
        </div>
      )}
    </section>
  )
}
