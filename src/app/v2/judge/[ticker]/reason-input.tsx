'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { saveReason } from '../../actions'
import styles from '../../v2.module.css'

type Status = 'idle' | 'saved' | 'failed'

export function ReasonInput({ id, initial }: { id: string; initial: string }) {
  const [text, setText] = useState(initial)
  const [status, setStatus] = useState<Status>('idle')
  const latest = useRef(initial)
  const saved = useRef(initial)
  const saving = useRef(false)
  const delay = useRef<ReturnType<typeof setTimeout>>(undefined)
  const hide = useRef<ReturnType<typeof setTimeout>>(undefined)

  // 저장은 한 번에 하나만 보낸다. 그래서 늦게 끝난 옛 저장이 새 내용을 덮지 않는다.
  const flush = useCallback(async () => {
    clearTimeout(delay.current)
    if (saving.current) return
    saving.current = true
    while (latest.current !== saved.current) {
      const value = latest.current
      let ok = false
      try {
        ok = (await saveReason(id, value)).ok
      } catch {
        // 연결 실패
      }
      clearTimeout(hide.current)
      if (!ok) {
        setStatus('failed')
        break
      }
      saved.current = value
      if (latest.current === value) {
        setStatus('saved')
        hide.current = setTimeout(() => setStatus('idle'), 1600)
      }
    }
    saving.current = false
  }, [id])

  // 화면을 벗어날 때 남은 입력을 저장한다.
  useEffect(
    () => () => {
      void flush()
      clearTimeout(hide.current)
    },
    [flush],
  )

  return (
    <>
      <input
        type="text"
        name="ticker-reason"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        maxLength={200}
        className={`${styles.find} ${styles.reason}`}
        placeholder="이유 한 줄"
        aria-label="이유 한 줄"
        value={text}
        onChange={e => {
          setText(e.target.value)
          latest.current = e.target.value
          clearTimeout(delay.current)
          delay.current = setTimeout(() => void flush(), 800)
        }}
        onBlur={() => void flush()}
      />
      <div className={styles.saveState} role="status">
        {status === 'saved' && '저장했습니다'}
        {status === 'failed' && (
          <>
            저장하지 못했습니다
            <button type="button" onClick={() => void flush()}>
              다시 저장
            </button>
          </>
        )}
      </div>
    </>
  )
}
