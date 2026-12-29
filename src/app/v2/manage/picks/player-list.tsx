'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { AiCard } from '@/lib/league/ai-cards'

import { addPlayer, removePlayer, restorePlayer } from '../../actions'
import styles from '../../v2.module.css'
import { NameForm } from './name-form'
import { PickCard } from './pick-card'

export function PlayerList({ cards, canAdd }: { cards: AiCard[]; canAdd: boolean }) {
  const [adding, setAdding] = useState(false)
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [toast, setToast] = useState<{ kind: string; name: string; on: boolean } | null>(null)
  const [message, setMessage] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  const hide = (kind: string, hide: boolean) =>
    setHidden(prev => {
      const next = new Set(prev)
      if (hide) next.add(kind)
      else next.delete(kind)
      return next
    })

  const dismiss = () => {
    clearTimeout(timer.current)
    setToast(t => t && { ...t, on: false })
  }

  const call = async (run: () => ReturnType<typeof removePlayer>) => {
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

  const add = async (name: string) => {
    const result = await addPlayer(name)
    if (!result.ok) return result.error
    // 삭제했던 선수는 같은 kind로 돌아온다.
    setHidden(new Set())
    dismiss()
    setAdding(false)
    return null
  }

  // 확인 없이 바로 지우고, 5초 동안 되돌릴 수 있게 한다.
  const remove = async ({ kind, name }: AiCard) => {
    hide(kind, true)
    clearTimeout(timer.current)
    setToast({ kind, name, on: true })
    timer.current = setTimeout(dismiss, 5000)
    if (!(await call(() => removePlayer(kind)))) {
      hide(kind, false)
      dismiss()
    }
  }

  const undo = (kind: string) => {
    dismiss()
    hide(kind, false)
    void call(() => restorePlayer(kind))
  }

  return (
    <>
      <div aria-live="polite">{message && <p className={styles.note}>{message}</p>}</div>
      {cards
        .filter(card => !hidden.has(card.kind))
        .map(card => (
          <PickCard key={card.kind} card={card} onRemove={() => remove(card)} />
        ))}
      {canAdd &&
        (adding ? (
          <NameForm submitLabel="추가" onSubmit={add} onCancel={() => setAdding(false)} />
        ) : (
          <button type="button" className={`${styles.bt} ${styles.wide}`} onClick={() => setAdding(true)}>
            선수 추가
          </button>
        ))}
      {toast &&
        createPortal(
          <div className={`${styles.toast} ${toast.on ? '' : styles.toastOff}`} role="status" inert={!toast.on}>
            <span>{toast.name} 삭제됨</span>
            <button type="button" onClick={() => undo(toast.kind)}>
              되돌리기
            </button>
          </div>,
          document.querySelector('[data-v2-frame]')!,
        )}
    </>
  )
}
