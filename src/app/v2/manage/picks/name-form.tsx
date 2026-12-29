'use client'

import { useState } from 'react'

import styles from '../../v2.module.css'

export function NameForm({
  initial = '',
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: string
  submitLabel: string
  /** 저장하지 못했으면 보여 줄 말을 돌려준다. */
  onSubmit: (name: string) => Promise<string | null>
  onCancel: () => void
}) {
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const error = await onSubmit(name)
      if (error) setMessage(error)
    } catch {
      setMessage('서버에 연결하지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      {/* search 칸이면 iOS가 연락처 자동 완성을 권하지 않는다. */}
      <input
        type="search"
        name="player-search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        autoFocus
        className={styles.field}
        value={name}
        aria-label="선수 이름"
        onChange={e => {
          setName(e.target.value)
          setMessage('')
        }}
      />
      <div aria-live="polite">{message && <p className={styles.note}>{message}</p>}</div>
      <div className={styles.two}>
        <button type="button" className={styles.bt} disabled={busy} onClick={onCancel}>
          취소
        </button>
        <button type="submit" className={`${styles.bt} ${styles.pri}`} disabled={busy || !name.trim()}>
          {submitLabel}
        </button>
      </div>
    </form>
  )
}
