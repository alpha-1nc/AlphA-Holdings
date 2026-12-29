'use client'

import { useCallback, useEffect, useState } from 'react'

import { sendTestPush } from '../../push-actions'
import { currentEndpoint, disablePush, enablePush, readPushState, type PushState } from '../../push-client'
import styles from '../../v2.module.css'

const MESSAGES: Partial<Record<PushState, string>> = {
  'no-key': '서버에 알림 키가 없습니다',
  'not-installed': '홈 화면에 추가한 앱에서 켤 수 있습니다',
  unsupported: '이 기기는 알림을 지원하지 않습니다',
  denied: '아이폰 설정의 알림에서 허용해 주세요',
}

const NOTICES = [
  ['AI 종목 점검', '점검할 선수가 남으면, 그 뒤 월요일마다'],
  ['순위 변동', '월요일에 boss 순위가 바뀌면'],
  ['기록 실패', '16:50에도 오늘 기록이 저장되지 않으면'],
  ['증권사 키 만료', '만료 30일 전과 7일 전'],
]

const reason = (error: unknown) => (error instanceof Error ? error.message : '알 수 없는 오류')

export function Alerts() {
  const [state, setState] = useState<PushState | null>(null)
  const [publicKey, setPublicKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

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

  const toggle = () =>
    state === 'on'
      ? run(async () => {
          await disablePush()
          await read()
        }, '끄지 못했습니다')
      : run(async () => setState(await enablePush(publicKey!)), '켜지 못했습니다')

  const test = () =>
    run(async () => {
      const endpoint = await currentEndpoint()
      if (!endpoint) throw new Error('이 기기의 구독이 없습니다')
      const result = await sendTestPush(endpoint)
      if (!result.ok) throw new Error(result.error)
      setMessage('시험 알림을 보냈습니다')
    }, '보내지 못했습니다')

  return (
    <div className={styles.pg}>
      {state && MESSAGES[state] && <p className={styles.hint}>{MESSAGES[state]}</p>}
      <div className={styles.two}>
        <button type="button" className={styles.btnMain} disabled={busy || (state !== 'on' && state !== 'off')} onClick={toggle}>
          {state === 'on' ? '알림 끄기' : '알림 켜기'}
        </button>
        {state === 'on' && (
          <button type="button" className={styles.btn} disabled={busy} onClick={test}>
            시험 알림 보내기
          </button>
        )}
      </div>
      <p className={styles.note} role="status">
        {message}
      </p>
      <div className={styles.list}>
        {NOTICES.map(([name, when]) => (
          <div key={name} className={styles.pk}>
            <span>
              {name}
              <small>{when}</small>
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
