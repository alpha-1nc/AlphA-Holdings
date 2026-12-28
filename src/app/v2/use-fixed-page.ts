'use client'

import { useEffect } from 'react'

import styles from './v2.module.css'

const BG = { light: '#f4f4f3', dark: '#101112' }

/** 상태 표시줄 색을 지금 밝기의 바탕색에 맞춘다. v2를 벗어나면 기존 값으로 돌아간다. */
function useThemeColor() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('[data-v2-root]')
    if (!root) return
    // 같은 이름의 meta는 앞선 것이 쓰인다. 기존 meta는 건드리지 않는다.
    const meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.prepend(meta)
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const sync = () => {
      const theme = root.dataset.theme ?? (media.matches ? 'light' : 'dark')
      meta.content = theme === 'light' ? BG.light : BG.dark
    }
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributeFilter: ['data-theme'] })
    media.addEventListener('change', sync)
    return () => {
      observer.disconnect()
      media.removeEventListener('change', sync)
      meta.remove()
    }
  }, [])
}

/** 스크롤할 수 있는 영역 안에서 더 움직일 수 있을 때만 끌기를 허용한다. */
function canScroll(target: Element, root: Element, dx: number, dy: number): boolean {
  const horizontal = Math.abs(dx) > Math.abs(dy)
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    const style = getComputedStyle(el)
    if (!/auto|scroll/.test(horizontal ? style.overflowX : style.overflowY)) continue
    const size = horizontal ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight
    if (size <= 0) continue
    const at = horizontal ? el.scrollLeft : el.scrollTop
    const delta = horizontal ? dx : dy
    if (delta > 0 ? at > 0 : at < size - 1) return true
  }
  return false
}

/** 바탕이 손가락을 따라 움직이지 않게 한다. */
function useTouchLock() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('[data-v2-root]')
    if (!root) return
    let x = 0
    let y = 0
    const start = (e: TouchEvent) => {
      x = e.touches[0].clientX
      y = e.touches[0].clientY
    }
    const move = (e: TouchEvent) => {
      const dx = e.touches[0].clientX - x
      const dy = e.touches[0].clientY - y
      start(e)
      // 두 손가락 확대와 확대한 뒤의 이동은 그대로 둔다.
      if (e.touches.length > 1 || (window.visualViewport?.scale ?? 1) > 1.01) return
      if (!e.cancelable || (dx === 0 && dy === 0) || !(e.target instanceof Element)) return
      // 입력 중인 칸의 커서 이동과 글자 선택
      if (e.target === document.activeElement && e.target.matches('input, textarea')) return
      // 그래프 훑기
      if (Math.abs(dx) > Math.abs(dy) && e.target.closest(`.${styles.ch}`)) return
      if (!canScroll(e.target, root, dx, dy)) e.preventDefault()
    }
    root.addEventListener('touchstart', start, { passive: true })
    root.addEventListener('touchmove', move, { passive: false })
    return () => {
      root.removeEventListener('touchstart', start)
      root.removeEventListener('touchmove', move)
    }
  }, [])
}

export function useFixedPage() {
  useThemeColor()
  useTouchLock()
}
