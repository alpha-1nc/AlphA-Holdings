'use client'

import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useLayoutEffect, useOptimistic, useRef, useState, useTransition } from 'react'

import { MenuToggleIcon } from '@/components/layout/menu-toggle-icon'

import { AdminDrawer, MANAGE_PAGES } from './admin-drawer'
import { Haptic } from './haptic'
import { registerAndSync } from './push-client'
import { THEME_KEY } from './theme'
import { TitleContext } from './title-context'
import { useFixedPage } from './use-fixed-page'
import styles from './v2.module.css'

const TABS = [
  { href: '/v2/today', label: '오늘', d: 'M4 20V11l8-7 8 7v9h-6v-6h-4v6z' },
  { href: '/v2/league', label: '리그', d: 'M5 20v-6M12 20V5M19 20v-9' },
  { href: '/v2/judge', label: '판단', d: 'M5 12.5l4.5 4.5L19 7' },
]

/** 이보다 오래 가려졌다가 돌아오면 새 내용을 불러온다. */
const RELOAD_AFTER_MS = 10 * 60 * 1000
/** 커서가 있으면 새로 불러오지 않는 입력 칸 */
const TEXT_FIELD = 'textarea, input:not([type="checkbox"]):not([type="radio"])'

const SUN_PATHS = [
  'M12.4058 17.7625C15.1672 17.7625 17.4058 15.5239 17.4058 12.7625C17.4058 10.0011 15.1672 7.76251 12.4058 7.76251C9.64434 7.76251 7.40576 10.0011 7.40576 12.7625C7.40576 15.5239 9.64434 17.7625 12.4058 17.7625Z',
  'M12.4058 1.76251V3.76251',
  'M12.4058 21.7625V23.7625',
  'M4.62598 4.98248L6.04598 6.40248',
  'M18.7656 19.1225L20.1856 20.5425',
  'M1.40576 12.7625H3.40576',
  'M21.4058 12.7625H23.4058',
  'M4.62598 20.5425L6.04598 19.1225',
  'M18.7656 6.40248L20.1856 4.98248',
]
const MOON_PATH =
  'M21.1918 13.2013C21.0345 14.9035 20.3957 16.5257 19.35 17.8781C18.3044 19.2305 16.8953 20.2571 15.2875 20.8379C13.6797 21.4186 11.9398 21.5294 10.2713 21.1574C8.60281 20.7854 7.07479 19.9459 5.86602 18.7371C4.65725 17.5283 3.81774 16.0003 3.4457 14.3318C3.07367 12.6633 3.18451 10.9234 3.76526 9.31561C4.346 7.70783 5.37263 6.29868 6.72501 5.25307C8.07739 4.20746 9.69959 3.56862 11.4018 3.41132C10.4052 4.75958 9.92564 6.42077 10.0503 8.09273C10.175 9.76469 10.8957 11.3364 12.0812 12.5219C13.2667 13.7075 14.8384 14.4281 16.5104 14.5528C18.1823 14.6775 19.8435 14.1979 21.1918 13.2013Z'

const themeRoot = () => document.querySelector<HTMLElement>('[data-v2-root]')

function toggleTheme() {
  const root = themeRoot()
  if (!root) return
  const light = root.dataset.theme
    ? root.dataset.theme === 'light'
    : window.matchMedia('(prefers-color-scheme: light)').matches
  const next = light ? 'dark' : 'light'
  root.dataset.theme = next
  try {
    localStorage.setItem(THEME_KEY, next)
  } catch {
    // 저장이 막혀 있으면 이번 화면에만 적용한다.
  }
}

/** 밝기에 따라 CSS가 둘 중 하나만 보여 준다. */
function Logo({ size, className }: { size: number; className?: string }) {
  return (
    <>
      <Image className={`${styles.dk} ${className ?? ''}`} src="/logo-dark.png" alt="" width={size} height={size} />
      <Image className={`${styles.lt} ${className ?? ''}`} src="/logo.png" alt="" width={size} height={size} />
    </>
  )
}

export function V2Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const main = useRef<HTMLElement>(null)
  const router = useRouter()
  // 관리 화면과 종목 화면은 상단에 뒤로 버튼과 제목을 두고 도크를 숨긴다.
  const manage = MANAGE_PAGES.find(page => page.href === pathname)
  const isStock = pathname.startsWith('/v2/judge/')
  const isSub = manage !== undefined || isStock
  const [pageTitle, setPageTitle] = useState('')
  useFixedPage()
  // 화면이 다 열리기 전에도 누른 메뉴를 보여 준다. 이동이 끝나거나 취소되면 실제 주소를 따른다.
  const [tabPath, setTabPath] = useOptimistic(pathname)
  const [, startMove] = useTransition()
  const tabIndex = TABS.findIndex(tab => tab.href === tabPath)
  const openTab = (href: string) =>
    startMove(() => {
      setTabPath(href)
      router.push(href)
    })
  useEffect(() => {
    void registerAndSync()
  }, [])
  useEffect(() => {
    let hiddenAt: number | null = null
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now()
        return
      }
      const long = hiddenAt !== null && Date.now() - hiddenAt > RELOAD_AFTER_MS
      hiddenAt = null
      if (!long || document.activeElement?.matches(TEXT_FIELD) || document.querySelector('[data-unsaved]')) return
      router.refresh()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [router])
  const entry = useRef(pathname)
  const movedInApp = useRef(false)

  useEffect(() => {
    if (pathname !== entry.current) movedInApp.current = true
    main.current?.scrollTo(0, 0)
  }, [pathname])

  const back = () => {
    if (movedInApp.current) router.back()
    else router.replace(isStock ? `/v2/judge${window.location.search}` : '/v2/league')
  }

  // iOS는 키보드가 올라오면 화면을 밀어 올린다. 바탕은 그대로 두고 안쪽 틀만 보이는 영역에 맞춘다.
  useEffect(() => {
    const viewport = window.visualViewport
    const frame = document.querySelector<HTMLElement>('[data-v2-frame]')
    if (!isSub || !viewport || !frame) return
    const fit = () => {
      if (viewport.scale > 1.01) return
      frame.style.top = `${viewport.offsetTop}px`
      frame.style.height = `${viewport.height}px`
    }
    fit()
    viewport.addEventListener('resize', fit)
    viewport.addEventListener('scroll', fit)
    return () => {
      viewport.removeEventListener('resize', fit)
      viewport.removeEventListener('scroll', fit)
      frame.style.top = frame.style.height = ''
    }
  }, [isSub])

  const close = useCallback(() => {
    setOpen(false)
    menuButton.current?.focus()
  }, [])

  // 다른 화면에서 넘어온 경우에는 레이아웃의 스크립트가 돌지 않는다.
  useLayoutEffect(() => {
    try {
      const stored = localStorage.getItem(THEME_KEY)
      const root = themeRoot()
      if (root && (stored === 'light' || stored === 'dark')) root.dataset.theme = stored
    } catch {
      // 휴대폰 설정을 따른다.
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  return (
    // PC에서는 가운데 틀의 바깥도 배경이다.
    <div className={styles.stage} onClick={e => open && e.target === e.currentTarget && close()}>
      <div className={`${styles.frame} ${open ? styles.dopen : ''} ${isSub ? styles.sub : ''}`} data-v2-frame>
        {pathname === '/v2/today' && <Logo size={620} className={styles.wm} />}
        <header className={styles.hd}>
          {isSub ? (
            <>
              <button type="button" className={styles.ib} aria-label="뒤로" onClick={back}>
                <svg viewBox="0 0 24 24" width="29" height="29" className={styles.backIcon} aria-hidden>
                  <path d="M15 5l-7 7 7 7" />
                </svg>
              </button>
              <h1 className={styles.title}>{manage?.title ?? pageTitle}</h1>
            </>
          ) : (
            <>
              <button
                ref={menuButton}
                type="button"
                className={styles.ib}
                aria-label={open ? '메뉴 닫기' : '메뉴 열기'}
                aria-expanded={open}
                aria-controls="v2-drawer"
                onClick={() => setOpen(v => !v)}
              >
                <MenuToggleIcon open={open} strokeWidth={2.1} width={33} height={33} className={styles.menuIcon} />
              </button>
              <div className={styles.br}>
                <Logo size={34} />
                <div>
                  AlphA <span>Holdings</span>
                </div>
              </div>
            </>
          )}
          <Haptic className={styles.ibHap} onPress={toggleTheme}>
            <button type="button" className={styles.ib} aria-label="화면 밝기 전환" onClick={toggleTheme}>
              <svg viewBox="0 0 25 25" width="28" height="28" className={styles.themeIcon} aria-hidden>
                {SUN_PATHS.map(d => (
                  <path key={d} className={styles.sun} pathLength={1} d={d} />
                ))}
                <path className={styles.moon} pathLength={1} d={MOON_PATH} />
              </svg>
            </button>
          </Haptic>
        </header>
        <button type="button" className={styles.ov} aria-label="메뉴 닫기" tabIndex={-1} onClick={close} />
        <AdminDrawer open={open} onNavigate={() => setOpen(false)} />
        <main ref={main} className={styles.main} inert={open}>
          <div key={pathname} className={styles.in}>
            <TitleContext value={setPageTitle}>{children}</TitleContext>
          </div>
        </main>
        {!isSub && (
          <nav className={styles.dock} aria-label="메뉴" inert={open}>
            {tabIndex >= 0 && (
              <i className={styles.key} style={{ '--k': tabIndex } as React.CSSProperties} aria-hidden />
            )}
            {TABS.map(tab => (
              <Haptic key={tab.href} onPress={() => openTab(tab.href)}>
                <Link
                  href={tab.href}
                  prefetch
                  aria-label={tab.label}
                  aria-current={tabPath === tab.href ? 'page' : undefined}
                  onNavigate={e => {
                    e.preventDefault()
                    openTab(tab.href)
                  }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d={tab.d} />
                  </svg>
                  <span>
                    <b>{tab.label}</b>
                  </span>
                </Link>
              </Haptic>
            ))}
          </nav>
        )}
      </div>
    </div>
  )
}
