import type { Currency } from '@/generated/prisma'
import { prisma } from '@/lib/prisma'
import { callBroker } from '@/lib/broker/rate-limit'
import { sanitizeError } from '@/lib/broker/sync-engine'
import { tossGet } from '@/lib/broker/toss-client'
import { findSyncWatchlist } from '@/lib/watchlist'
import { FX_TICKER } from './collect-fx'
import { guessMarket, isDayFinished, marketDay, normalizeTicker, type Market } from './market-date'

const PROFILE_ID = process.env.SYNC_PROFILE_ID!

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_PAGES = 500
const BENCHMARK = 'SPY'
/** 거래가 없는 종목을 full로 받을 때의 시작일 */
const DEFAULT_FROM = new Date('2026-10-01T00:00:00.000Z')
/** 저장값과 이 비율 넘게 다르면(주식 분할 등) 전체를 다시 받는다. */
const REWRITE_THRESHOLD = 0.005

interface Target {
  ticker: string
  market: Market
  held: boolean
}

interface PriceRow {
  ticker: string
  market: Market
  date: Date
  close: number
  currency: Currency
}

export async function collectPrices({ full }: { full: boolean }) {
  const targets = await findTargets()
  const firstTrades = await findFirstTradeDays()
  const earliestTrade = [...firstTrades.values()].sort((a, b) => a.getTime() - b.getTime())[0]

  const failed: string[] = []
  const requiredFailed: string[] = []

  for (const target of targets) {
    try {
      if (full) {
        const firstTrade = target.ticker === BENCHMARK ? earliestTrade : firstTrades.get(target.ticker)
        const from = firstTrade ? new Date(firstTrade.getTime() - 7 * DAY_MS) : DEFAULT_FROM
        await savePrices(await fetchCandles(target, from))
      } else {
        await fillRecent(target)
      }
    } catch (error) {
      console.warn(`[prices] ${target.ticker} 실패: ${sanitizeError(error)}`)
      failed.push(target.ticker)
      if (target.held || target.ticker === BENCHMARK) requiredFailed.push(target.ticker)
    }
  }

  if (requiredFailed.length > 0) {
    throw new Error(`종가 수집 실패 (SPY·보유 종목): ${requiredFailed.join(', ')} / 전체 실패 종목: ${failed.join(', ')}`)
  }

  console.log(`[prices] ${targets.length}종목 중 ${failed.length}종목 실패`)
  return { tickerCount: targets.length, failed }
}

async function findTargets(): Promise<Target[]> {
  const [transactions, holdings, positions, watchlist] = await Promise.all([
    prisma.transaction.findMany({
      where: { profileId: PROFILE_ID },
      select: { ticker: true, currency: true },
      distinct: ['ticker', 'currency'],
    }),
    prisma.holding.findMany({
      where: { profileId: PROFILE_ID, accountType: { not: 'CASH' } },
      select: { ticker: true, currency: true, source: true },
    }),
    prisma.playerPosition.findMany({
      where: { ticker: { not: 'CASH' } },
      select: { ticker: true, market: true },
      distinct: ['ticker', 'market'],
    }),
    findSyncWatchlist(),
  ])

  const found = new Map<string, { market?: Market; held: boolean; unsupported: boolean }>()
  const add = (rawTicker: string, hint: string | null, held = false) => {
    const ticker = normalizeTicker(rawTicker)
    const entry = found.get(ticker) ?? { held: false, unsupported: false }
    if (hint === 'KRW' || hint === 'KR') entry.market = 'KR'
    else if (hint === 'USD' || hint === 'US') entry.market = 'US'
    else if (hint === 'JPY') entry.unsupported = true
    entry.held ||= held
    found.set(ticker, entry)
  }

  add(BENCHMARK, 'US')
  transactions.forEach(t => add(t.ticker, t.currency))
  // 실패가 전체 실패가 되는 것은 증권사 연동 종목만. MANUAL은 failed에만 남긴다.
  holdings.forEach(h => add(h.ticker, h.currency, h.source === 'TOSS' || h.source === 'KIS'))
  positions.forEach(p => add(p.ticker, p.market))
  watchlist.forEach(w => add(w.ticker, w.addedCurrency))

  // DailyPrice는 US·KR만 다루므로 엔화 종목은 제외
  // 환율은 따로 받는다.
  found.delete(FX_TICKER)

  return [...found]
    .filter(([, entry]) => entry.market !== undefined || !entry.unsupported)
    .map(([ticker, entry]) => ({
      ticker,
      market: entry.market ?? guessMarket(ticker),
      held: entry.held,
    }))
}

async function findFirstTradeDays() {
  const transactions = await prisma.transaction.findMany({
    where: { profileId: PROFILE_ID },
    select: { ticker: true, currency: true, orderedAt: true, filledAt: true },
  })
  const first = new Map<string, Date>()
  for (const t of transactions) {
    const ticker = normalizeTicker(t.ticker)
    const day = marketDay(t.filledAt ?? t.orderedAt, t.currency === 'USD' ? 'US' : 'KR')
    const current = first.get(ticker)
    if (!current || day < current) first.set(ticker, day)
  }
  return first
}

/** from 날짜에 닿을 때까지 받는다. from이 없으면 한 페이지만. 끝나지 않은 하루는 제외. */
async function fetchCandles({ ticker, market }: Target, from?: Date): Promise<PriceRow[]> {
  const rows = new Map<number, PriceRow>()
  const cursors = new Set<string>()
  let before: string | undefined

  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw new Error(`캔들이 ${MAX_PAGES}페이지를 넘음`)

    const params: Record<string, string> = { interval: '1d', count: '200', symbol: ticker }
    if (before) params.before = before
    const data = await callBroker('TOSS', () => tossGet('/api/v1/candles', params))
    const candles: { timestamp: string; closePrice: string; currency: Currency }[] = data.result?.candles
    if (!Array.isArray(candles)) throw new Error('캔들 목록이 배열이 아님')
    if (page === 1 && candles.length === 0) throw new Error('캔들이 없음')

    let oldest: Date | undefined
    for (const candle of candles) {
      const date = marketDay(new Date(candle.timestamp), market)
      if (!oldest || date < oldest) oldest = date
      const close = Number.parseFloat(candle.closePrice)
      if (!Number.isFinite(close) || !isDayFinished(date, market)) continue
      rows.set(date.getTime(), { ticker, market, date, close, currency: candle.currency })
    }

    const next: string | null | undefined = data.result.nextBefore
    if (!from || !next || !oldest || oldest <= from) break
    if (cursors.has(next)) throw new Error('캔들의 nextBefore가 반복됨')
    cursors.add(next)
    before = next
  }

  return [...rows.values()]
}

async function findStored(ticker: string) {
  const stored = await prisma.dailyPrice.findMany({
    where: { ticker },
    select: { date: true, close: true },
    orderBy: { date: 'asc' },
  })
  return {
    earliest: stored[0]?.date,
    closes: new Map(stored.map(p => [p.date.getTime(), p.close])),
  }
}

/** 없는 날짜는 추가하고, 값이 다른 날짜는 덮어쓴다. */
async function savePrices(rows: PriceRow[]) {
  if (rows.length === 0) return
  const { closes } = await findStored(rows[0].ticker)

  const missing = rows.filter(r => !closes.has(r.date.getTime()))
  const changed = rows.filter(r => closes.has(r.date.getTime()) && closes.get(r.date.getTime()) !== r.close)

  await prisma.$transaction([
    ...(missing.length > 0 ? [prisma.dailyPrice.createMany({ data: missing })] : []),
    ...changed.map(r =>
      prisma.dailyPrice.update({
        where: { ticker_date: { ticker: r.ticker, date: r.date } },
        data: { close: r.close, market: r.market, currency: r.currency },
      }),
    ),
  ])
}

async function fillRecent(target: Target) {
  const rows = await fetchCandles(target)
  const { earliest, closes } = await findStored(target.ticker)

  const adjusted = rows.some(r => {
    const stored = closes.get(r.date.getTime())
    return stored !== undefined && Math.abs(r.close - stored) > stored * REWRITE_THRESHOLD
  })

  if (adjusted) {
    console.log(`[prices] ${target.ticker} 저장값과 차이 발생, 전체 다시 받음`)
    await savePrices(await fetchCandles(target, earliest))
    return
  }

  await savePrices(rows.filter(r => !closes.has(r.date.getTime())))
}
