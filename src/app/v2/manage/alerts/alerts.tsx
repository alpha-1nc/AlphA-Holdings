'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import type { NotificationKind } from '@/lib/push/kinds'

import { loadDisabledNotifications, saveNotificationSetting, sendTestPush } from '../../push-actions'
import { currentEndpoint, disablePush, enablePush, readPushState, type PushState } from '../../push-client'
import styles from '../../v2.module.css'

const MESSAGES: Partial<Record<PushState, string>> = {
  'no-key': '서버에 알림 키가 없습니다',
  'not-installed': '홈 화면에 추가한 앱에서 켤 수 있습니다',
  unsupported: '이 기기는 알림을 지원하지 않습니다',
  denied: '아이폰 설정의 알림에서 허용해 주세요',
}

const NOTICES: [NotificationKind, string, string][] = [
  ['review', 'AI 종목 점검', '점검할 선수가 남으면, 그 뒤 월요일마다'],
  ['rank', '순위 변동', '월요일에 내 순위가 바뀌면'],
  ['failure', '기록 실패', '16:50에도 오늘 기록이 저장되지 않으면'],
  ['expiry', '증권사 키 만료', '만료 30일 전과 7일 전'],
]

type Values = Record<NotificationKind, boolean>

const ALL_ON: Values = { review: true, rank: true, failure: true, expiry: true }

/** 종류별 설정. 누르면 바로 바꾸고, 종류마다 차례로 저장해 마지막 상태가 남게 한다. */
function useKinds() {
  const [values, setValues] = useState<Values>(ALL_ON)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const wanted = useRef<Values>({ ...ALL_ON })
  /** 서버에 저장된 값. 저장 중이 아닐 때 wanted와 같다. */
  const saved = useRef<Values>({ ...ALL_ON })
  const saving = useRef(new Set<NotificationKind>())

  useEffect(() => {
    let alive = true
    void (async () => {
      const result = await loadDisabledNotifications().catch(() => ({ ok: false as const }))
      if (!alive) return
      if (result.ok) {
        const next = { ...ALL_ON }
        for (const [kind] of NOTICES) next[kind] = !result.off.includes(kind)
        wanted.current = { ...next }
        saved.current = { ...next }
        setValues(next)
      } else {
        setError('설정을 읽지 못했습니다')
      }
      setLoaded(true)
    })()
    return () => {
      alive = false
    }
  }, [])

  const change = async (kind: NotificationKind, enabled: boolean) => {
    wanted.current[kind] = enabled
    setValues({ ...wanted.current })
    setError('')
    if (saving.current.has(kind)) return
    saving.current.add(kind)
    let unsure = false
    while (unsure || wanted.current[kind] !== saved.current[kind]) {
      const next = wanted.current[kind]
      const ok = await saveNotificationSetting(kind, next).then(
        result => result.ok,
        () => false,
      )
      unsure = false
      if (ok) {
        saved.current[kind] = next
      } else if (wanted.current[kind] === next) {
        wanted.current[kind] = saved.current[kind]
        setValues({ ...wanted.current })
        setError('저장하지 못했습니다')
      } else {
        // 그 사이에 다시 눌렀다. 실패한 요청이 반영됐을 수 있으니 마지막 상태를 다시 저장한다.
        unsure = true
      }
    }
    saving.current.delete(kind)
  }

  return { values, loaded, error, change }
}

function Switch({
  name,
  when,
  checked,
  disabled,
  dim,
  onChange,
}: {
  name: React.ReactNode
  when?: string
  checked: boolean
  disabled: boolean
  dim?: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className={`${styles.pk} ${styles.sr} ${dim ? styles.off : ''}`}>
      <span>
        {name}
        {when && <small>{when}</small>}
      </span>
      <input
        type="checkbox"
        {...{ switch: '' }}
        className={styles.sw}
        checked={checked}
        disabled={disabled}
        onChange={e => onChange(e.target.checked)}
      />
    </label>
  )
}

const reason = (error: unknown) => (error instanceof Error ? error.message : '알 수 없는 오류')

export function Alerts() {
  const [state, setState] = useState<PushState | null>(null)
  const [publicKey, setPublicKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  /** 켜거나 끄는 동안 스위치가 향하는 값 */
  const [switching, setSwitching] = useState<boolean | null>(null)
  const kinds = useKinds()

  const read = useCallback(async () => {
    try {
      const result = await readPushState()
      setPublicKey(result.publicKey)
      setState(result.state)
    } catch (error) {
      setMessage(`상태를 확인하지 못했습니다: ${reason(error)}`)
    }
  }, [])

  useEffect(() => {
    void read()
  }, [read])

  async function run(task: () => Promise<void>, failure: string) {
    setBusy(true)
    setMessage('')
    try {
      await task()
    } catch (error) {
      setMessage(`${failure}: ${reason(error)}`)
    } finally {
      setBusy(false)
    }
  }

  // 허용 요청은 enablePush의 첫 줄이라 누른 순간에 일어난다.
  const toggle = async (next: boolean) => {
    setSwitching(next)
    await run(
      next
        ? async () => setState(await enablePush(publicKey!))
        : async () => {
            await disablePush()
            await read()
          },
      next ? '켜지 못했습니다' : '끄지 못했습니다',
    )
    setSwitching(null)
  }

  const test = () =>
    run(async () => {
      const endpoint = await currentEndpoint()
      if (!endpoint) throw new Error('이 기기의 구독이 없습니다')
      const result = await sendTestPush(endpoint)
      if (!result.ok) throw new Error(result.error)
      setMessage('시험 알림을 보냈습니다')
    }, '보내지 못했습니다')

  const on = state === 'on'
  // 알림 받기가 꺼져 있으면 저장된 값과 상관없이 아래 스위치도 꺼진 모양이다.
  const shownOn = switching ?? on

  return (
    <div className={styles.pg}>
      {state && MESSAGES[state] && <p className={styles.hint}>{MESSAGES[state]}</p>}
      <section className={`${styles.card} ${styles.sf} ${styles.ma}`}>
        <Switch
          name={<b>알림 받기</b>}
          checked={shownOn}
          disabled={busy || (state !== 'on' && state !== 'off')}
          onChange={toggle}
        />
      </section>
      <p className={styles.note} role="status">
        {message || kinds.error}
      </p>
      <div className={styles.list}>
        {NOTICES.map(([kind, name, when]) => (
          <Switch
            key={kind}
            name={name}
            when={when}
            checked={shownOn && kinds.values[kind]}
            disabled={!on || !kinds.loaded}
            dim={!on}
            onChange={next => void kinds.change(kind, next)}
          />
        ))}
      </div>
      <button type="button" className={`${styles.bt} ${styles.wide} ${styles.testPush}`} disabled={!on || busy} onClick={test}>
        시험 알림 보내기
      </button>
    </div>
  )
}
