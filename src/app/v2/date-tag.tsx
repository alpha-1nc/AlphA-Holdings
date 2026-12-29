'use client'

import { useLayoutEffect, useRef } from 'react'

/** 그래프를 훑을 때 세로선 위의 날짜. 양 끝에서는 글자가 잘리지 않게 안쪽으로 민다. */
export function DateTag({ x, width, text }: { x: number; width: number; text: string }) {
  const ref = useRef<SVGTextElement>(null)

  useLayoutEffect(() => {
    const el = ref.current!
    const half = el.getComputedTextLength() / 2
    el.setAttribute('x', String(Math.max(half, Math.min(width - half, x))))
  }, [x, width, text])

  return (
    <text ref={ref} y={-5} textAnchor="middle" fill="var(--ink)" fontSize={13} fontWeight={600}>
      {text}
    </text>
  )
}
