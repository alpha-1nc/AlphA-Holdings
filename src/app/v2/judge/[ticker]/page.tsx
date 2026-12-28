import { sanitizeError } from '@/lib/broker/sync-engine'
import { evaluateNow, loadPriceBook, monthsLater } from '@/lib/decisions/score'
import { kstDateKey } from '@/lib/kst-date'
import { loadNames } from '@/lib/names'
import { prisma } from '@/lib/prisma'

import { koDate } from '../../format'
import { LoadError } from '../../league/load-error'
import { KINDS, toKind, type KindKey } from '../kinds'
import { StockScreen, type DecisionView, type Outcome } from './stock-screen'

export const dynamic = 'force-dynamic'

const LABELS: Record<string, string> = { BUY: '매수', SELL: '매도', SKIP: '안 삼' }

async function load(ticker: string, year: unknown, kind: KindKey) {
  const [all, nameOf] = await Promise.all([
    prisma.decision.findMany({ where: { ticker }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    loadNames(),
  ])
  const yearOf = (date: Date) => String(date.getUTCFullYear())
  const selected = typeof year === 'string' && /^\d{4}$/.test(year) ? year : all[0] && yearOf(all[0].date)
  const decisions = all.filter(
    d => yearOf(d.date) === selected && (kind === 'all' || d.kind.toLowerCase() === kind),
  )
  const book = await loadPriceBook([ticker])
  const now = new Date()
  const today = kstDateKey(now)

  // 끝 날짜 전에 닫은 판단은 그 기간의 결과를 보여 주지 않는다.
  const outcome = (score: number | null, date: Date, months: number, closedAt: Date | null): Outcome | null => {
    const end = monthsLater(date, months)
    if (closedAt && closedAt < end) return null
    if (score !== null) return { score }
    const key = end.toISOString().slice(0, 10)
    if (key < today) return { score: null }
    const prefix = key.slice(0, 4) === today.slice(0, 4) ? '' : `${key.slice(0, 4)}년 `
    return { waiting: `${prefix}${koDate(key)}` }
  }

  const views: DecisionView[] = decisions.map(d => {
    const current = evaluateNow(d, book, now)
    return {
      id: d.id,
      label: LABELS[d.kind] ?? d.kind,
      date: koDate(d.date.toISOString().slice(0, 10)),
      currency: d.currency,
      startLabel: d.kind === 'SKIP' ? '추가한 날 가격' : `${LABELS[d.kind]} 가격`,
      startPrice: d.startPrice,
      priceEstimated: d.priceEstimated,
      closed: d.closedAt !== null,
      endPrice: current.price,
      score: current.score,
      after3m: outcome(d.score3m, d.date, 3, d.closedAt),
      after1y: outcome(d.score1y, d.date, 12, d.closedAt),
      reason: d.reason ?? '',
    }
  })
  return { name: nameOf(ticker), views }
}

export default async function V2StockPage({
  params,
  searchParams,
}: {
  params: Promise<{ ticker: string }>
  searchParams: Promise<{ year?: string | string[]; kind?: string | string[] }>
}) {
  const [{ ticker }, { year, kind }] = await Promise.all([params, searchParams])
  const selected = toKind(kind)
  let data: Awaited<ReturnType<typeof load>>
  try {
    data = await load(decodeURIComponent(ticker), year, selected)
  } catch (error) {
    console.error('[v2] 종목의 판단을 불러오지 못함:', sanitizeError(error))
    return <LoadError what="판단 기록을" reason={sanitizeError(error)} />
  }
  return <StockScreen name={data.name} decisions={data.views} empty={KINDS.find(k => k.key === selected)!.empty} />
}
