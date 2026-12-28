import type { Decision } from '@/generated/prisma'
import { prisma } from '@/lib/prisma'
import { FX_TICKER } from '@/lib/market/collect-fx'
import { marketDay, type Market } from '@/lib/market/market-date'

const BENCHMARK = 'SPY'

export type Scorable = Pick<
  Decision,
  'kind' | 'ticker' | 'market' | 'date' | 'startPrice' | 'spyPrice' | 'closedAt'
>

export interface PriceBook {
  /** date 이하(strict면 미만)의 가장 최근 값 */
  latest(ticker: string, date: Date, strict?: boolean): number | null
  lastDate(ticker: string): Date | null
}

/** 필요한 종가를 한 번에 읽는다. SPY와 환율은 늘 함께 읽는다. */
export async function loadPriceBook(tickers: string[]): Promise<PriceBook> {
  const rows = await prisma.dailyPrice.findMany({
    where: { ticker: { in: [...new Set([...tickers, BENCHMARK, FX_TICKER])] } },
    select: { ticker: true, date: true, close: true },
    orderBy: { date: 'asc' },
  })
  const series = new Map<string, { date: Date; close: number }[]>()
  for (const row of rows) {
    const list = series.get(row.ticker)
    if (list) list.push(row)
    else series.set(row.ticker, [row])
  }

  return {
    latest(ticker, date, strict = false) {
      const list = series.get(ticker)
      if (!list) return null
      const limit = date.getTime()
      let low = 0
      let high = list.length
      while (low < high) {
        const mid = (low + high) >> 1
        const time = list[mid].date.getTime()
        if (strict ? time < limit : time <= limit) low = mid + 1
        else high = mid
      }
      return low > 0 ? list[low - 1].close : null
    },
    lastDate: ticker => series.get(ticker)?.at(-1)?.date ?? null,
  }
}

/** end 날짜의 가격과 S&P500 대비 점수(%p). 필요한 가격이 하나라도 없으면 점수는 null */
export function evaluate(decision: Scorable, end: Date, book: PriceBook) {
  const korean = decision.market === 'KR'
  const price = book.latest(decision.ticker, end)
  const spyEnd = book.latest(BENCHMARK, end, korean)
  // 한국 종목은 S&P500도 원화 수익률로 비교한다.
  const startFx = korean ? book.latest(FX_TICKER, decision.date) : 1
  const endFx = korean ? book.latest(FX_TICKER, end) : 1

  const { startPrice, spyPrice } = decision
  if (price === null || spyEnd === null || !startFx || !endFx || !spyPrice || !(startPrice > 0)) {
    return { price, score: null }
  }
  const stock = price / startPrice - 1
  const spy = (spyEnd * endFx) / (spyPrice * startFx) - 1
  const score = (decision.kind === 'BUY' ? stock - spy : spy - stock) * 100
  return { price, score }
}

/** 지금 점수. 닫은 판단은 닫은 날로 고정한다. */
export function evaluateNow(decision: Scorable, book: PriceBook, now: Date = new Date()) {
  return evaluate(decision, decision.closedAt ?? marketDay(now, decision.market as Market), book)
}

/** 달력으로 months개월 뒤. 그 날이 없으면 그 달의 말일 */
export function monthsLater(date: Date, months: number): Date {
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth() + months
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay)))
}

const HORIZONS = [
  { field: 'score3m', months: 3 },
  { field: 'score1y', months: 12 },
] as const

/** 기간이 찬 3개월·1년 점수를 채운다. 한 번 저장한 값은 바꾸지 않는다. */
export async function saveScores(): Promise<number> {
  const decisions = await prisma.decision.findMany({
    where: { OR: [{ score3m: null }, { score1y: null }] },
  })
  const book = await loadPriceBook(decisions.map(d => d.ticker))
  const updates = []
  for (const decision of decisions) {
    for (const { field, months } of HORIZONS) {
      if (decision[field] !== null) continue
      const end = monthsLater(decision.date, months)
      if (decision.closedAt && decision.closedAt < end) continue
      // 계산에 쓰는 값이 모두 끝 날짜까지 저장돼 있어야 한다. 모자라면 다음 실행에서 다시 본다.
      const needed = [BENCHMARK, decision.ticker, ...(decision.market === 'KR' ? [FX_TICKER] : [])]
      if (needed.some(ticker => !((book.lastDate(ticker)?.getTime() ?? 0) >= end.getTime()))) continue
      const { score } = evaluate(decision, end, book)
      if (score === null) continue
      updates.push(prisma.decision.updateMany({ where: { id: decision.id, [field]: null }, data: { [field]: score } }))
    }
  }
  if (updates.length > 0) await prisma.$transaction(updates)

  console.log(`[scores] ${updates.length}건 저장`)
  return updates.length
}
