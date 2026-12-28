'use client'

import { createContext } from 'react'

/** 화면마다 제목이 다른 하위 화면이 상단 제목을 알려 준다. */
export const TitleContext = createContext<(title: string) => void>(() => {})
