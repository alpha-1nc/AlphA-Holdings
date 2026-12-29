'use client'

import { useSyncExternalStore } from 'react'

import styles from './v2.module.css'

/** switch 입력을 지원하는 터치 기기에서만 겹친다. */
function canTap() {
  try {
    return 'switch' in document.createElement('input') && window.matchMedia('(pointer: coarse)').matches
  } catch {
    return false
  }
}

const subscribe = () => () => {}

/**
 * iOS는 손가락이 switch 입력을 직접 눌렀을 때만 진동한다. 버튼이나 링크 위에 투명한 switch를 겹치고,
 * 눌리면 원래 동작(onPress)을 실행한다. 키보드와 화면 읽기는 아래의 원래 요소를 쓴다.
 */
export function Haptic({
  onPress,
  className,
  children,
}: {
  onPress: () => void
  className?: string
  children: React.ReactNode
}) {
  const overlay = useSyncExternalStore(subscribe, canTap, () => false)

  return (
    <span className={`${styles.hap} ${className ?? ''}`}>
      {children}
      {overlay && (
        <input
          type="checkbox"
          {...{ switch: '' }}
          aria-hidden
          tabIndex={-1}
          onChange={e => {
            e.currentTarget.blur()
            onPress()
          }}
        />
      )}
    </span>
  )
}
