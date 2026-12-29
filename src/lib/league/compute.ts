import { prisma } from '@/lib/prisma'
import { normalizeTicker, type Market } from '@/lib/market/market-date'
import { AI_WHERE, type PlayerKind } from './players'

const BASE_INDEX = 100
const TOLERANCE = 0.000001
const CASH = 'CASH'
const BENCHMARK = 'SPY'

export interface Contribution {
  ticker: string
  market: Market
  /** 그날 비중 0~1 */
  weight: number
  /** 시작부터 누적한 기여도(%p) */
  value: number
}

export interface PlayerDay {
  date: Date
  indexValue: number
  contributions: Contribution[]
}

export interface PlayerResult {
  kind: PlayerKind
  days: PlayerDay[]
}

interface Holding {
  ticker: string
  market: Market
  weight: number
  name?: string | null
}

interface SnapshotPosition {
  ticker: string
  accountType: string
  currency: string
  quantity: number
  marketValueKrw: number
}

interface Snapshot {
  date: Date
  usdRate: number | null
  positions: unknown
}

interface Batch {
  effectiveFrom: Date
  holdings: Holding[]
}

const dayKey = (date: Date) => date.toISOString().slice(0, 10)

/** 날짜 D의 가격과 환율 */
interface Quotes {
  price(holding: Holding, date: Date): number
  rate(date: Date): number
  hasAnyPrice(ticker: string): boolean
}

export async function loadQuotes(tickers: string[], end: Date, snapshots: Snapshot[]): Promise<Quotes> {
  const rows = await prisma.dailyPrice.findMany({
    where: { ticker: { in: tickers } },
    select: { ticker: true, date: true, close: true },
    orderBy: { date: 'asc' },
  })
  const closes = new Map<string, { date: Date; close: number }[]>()
  for (const row of rows) {
    if (row.date > end) continue
    const list = closes.get(row.ticker)
    if (list) list.push(row)
    else closes.set(row.ticker, [row])
  }
  const stored = new Set(rows.map(r => r.ticker))

  return {
    hasAnyPrice: ticker => stored.has(ticker),
    price({ ticker, market, name }, date) {
      const found = closes
        .get(ticker)
        ?.findLast(p => (market === 'US' ? p.date < date : p.date <= date))
      const label = name ? `${name}(${ticker})` : ticker
      if (!found) throw new Error(`종가가 없음: ${label}, ${dayKey(date)}`)
      if (!(found.close > 0)) throw new Error(`종가가 0 이하: ${label}, ${dayKey(found.date)}`)
      return found.close
    },
    rate(date) {
      const found = snapshots.findLast(s => s.date <= date && s.usdRate !== null)
      if (!found) throw new Error(`환율이 없음: ${dayKey(date)}`)
      if (!(found.usdRate! > 0)) throw new Error(`환율이 0 이하: ${dayKey(found.date)}`)
      return found.usdRate!
    },
  }
}

export function multiplier(quotes: Quotes, holding: Holding, previous: Date, date: Date): number {
  if (holding.ticker === CASH) return 1
  const ratio = quotes.price(holding, date) / quotes.price(holding, previous)
  return holding.market === 'US' ? ratio * (quotes.rate(date) / quotes.rate(previous)) : ratio
}

/**
 * dates를 처음부터 따라가며 지수와 기여도를 계산한다.
 * rebalanceAt은 새 비중을 맞추는 날에만 비중을 돌려준다.
 */
function simulate(
  kind: PlayerKind,
  dates: Date[],
  quotes: Quotes,
  rebalanceAt: (date: Date, index: number) => Holding[] | null,
): PlayerResult {
  let held = new Map<string, { market: Market; value: number }>()
  const cumulative = new Map<string, { market: Market; value: number }>()
  const days: PlayerDay[] = []
  let indexValue = BASE_INDEX

  dates.forEach((date, i) => {
    if (i > 0) {
      indexValue = 0
      for (const [ticker, position] of held) {
        const holding = { ticker, market: position.market, weight: 0 }
        const value = position.value * multiplier(quotes, holding, dates[i - 1], date)
        cumulative.get(ticker)!.value += value - position.value
        position.value = value
        indexValue += value
      }
    }

    const target = rebalanceAt(date, i)
    if (target) {
      held = new Map()
      for (const holding of target) {
        // 새 비중은 그날 가격이 있어야 맞출 수 있다.
        if (holding.ticker !== CASH) {
          quotes.price(holding, date)
          if (holding.market === 'US') quotes.rate(date)
        }
        const value = (held.get(holding.ticker)?.value ?? 0) + indexValue * holding.weight
        held.set(holding.ticker, { market: holding.market, value })
        if (!cumulative.has(holding.ticker)) cumulative.set(holding.ticker, { market: holding.market, value: 0 })
      }
    }

    const total = [...cumulative.values()].reduce((sum, c) => sum + c.value, 0)
    const heldTotal = [...held.values()].reduce((sum, p) => sum + p.value, 0)
    if (
      Math.abs(total - (indexValue - BASE_INDEX)) > TOLERANCE ||
      Math.abs(heldTotal - indexValue) > TOLERANCE
    ) {
      throw new Error(`${kind} ${dayKey(date)}: 기여도 합과 지수가 맞지 않음`)
    }

    const contributions = [...cumulative]
      .map(([ticker, c]) => ({
        ticker,
        market: held.get(ticker)?.market ?? c.market,
        weight: (held.get(ticker)?.value ?? 0) / indexValue,
        value: c.value,
      }))
      .sort((a, b) => b.value - a.value)
    days.push({ date, indexValue, contributions })
  })

  return { kind, days }
}

function readPositions(snapshot: Snapshot): SnapshotPosition[] {
  if (!Array.isArray(snapshot.positions)) throw new Error(`스냅샷에 보유 종목이 없음: ${dayKey(snapshot.date)}`)
  return (snapshot.positions as SnapshotPosition[]).map(p => ({ ...p, ticker: normalizeTicker(p.ticker) }))
}

/** accountType + ticker + quantity */
function composition(positions: SnapshotPosition[]): string {
  const quantities = new Map<string, number>()
  for (const p of positions) {
    const key = `${p.accountType}|${p.ticker}`
    quantities.set(key, (quantities.get(key) ?? 0) + p.quantity)
  }
  return JSON.stringify([...quantities].sort(([a], [b]) => a.localeCompare(b)))
}

/** 스냅샷 평가금 비중. CASH와 종가가 전혀 없는 종목은 빼고 100%를 만든다. */
function bossWeights(snapshot: Snapshot, quotes: Quotes, warnings: Set<string>): Holding[] {
  const values = new Map<string, { market: Market; value: number }>()
  for (const p of readPositions(snapshot)) {
    if (p.accountType === CASH || p.ticker === CASH || p.quantity === 0) continue

    const market: Market | null = p.currency === 'USD' ? 'US' : p.currency === 'KRW' ? 'KR' : null
    if (!market || !quotes.hasAnyPrice(p.ticker)) {
      warnings.add(`AlphA Holdings 비중에서 제외(종가 없음): ${p.ticker}`)
      continue
    }
    if (!(p.marketValueKrw > 0)) throw new Error(`평가금이 0 이하이거나 없음: ${p.ticker}, ${dayKey(snapshot.date)}`)
    values.set(p.ticker, { market, value: (values.get(p.ticker)?.value ?? 0) + p.marketValueKrw })
  }

  const total = [...values.values()].reduce((sum, v) => sum + v.value, 0)
  if (!(total > 0)) throw new Error(`AlphA Holdings 비중을 만들 종목이 없음: ${dayKey(snapshot.date)}`)
  return [...values].map(([ticker, v]) => ({ ticker, market: v.market, weight: v.value / total }))
}

/** 선수의 PlayerPosition을 effectiveFrom 오름차순 묶음으로 */
async function loadBatches(seasonId: string) {
  const players = await prisma.leaguePlayer.findMany({
    where: { seasonId, OR: [AI_WHERE, { kind: 'CANDIDATES' }] },
    include: { positions: { orderBy: { effectiveFrom: 'asc' } } },
    orderBy: { createdAt: 'asc' },
  })

  return players
    .filter(player => player.positions.length > 0)
    .map(player => {
      const batches: Batch[] = []
      for (const p of player.positions) {
        let batch = batches.at(-1)
        if (!batch || batch.effectiveFrom.getTime() !== p.effectiveFrom.getTime()) {
          batch = { effectiveFrom: p.effectiveFrom, holdings: [] }
          batches.push(batch)
        }
        batch.holdings.push({
          ticker: normalizeTicker(p.ticker),
          market: p.market as Market,
          weight: p.weight,
          name: p.name,
        })
      }
      return { kind: player.kind as PlayerKind, batches }
    })
}

/**
 * 저장 없이 시작일부터 종료일까지 전부 계산한다.
 * seasonId가 없으면 BOSS·BOSS_FROZEN·SP500만 계산한다.
 */
export async function compute({ start, end, seasonId }: { start: Date; end: Date; seasonId?: string }) {
  const allSnapshots: Snapshot[] = await prisma.portfolioSnapshot.findMany({
    where: { profileId: process.env.SYNC_PROFILE_ID!, snapshotKind: 'DAILY', date: { lte: end } },
    select: { date: true, usdRate: true, positions: true },
    orderBy: { date: 'asc' },
  })
  const snapshots = allSnapshots.filter(s => s.date >= start)
  const dates = snapshots.map(s => s.date)
  const warnings = new Set<string>()

  if (dates.length === 0) {
    return { baseDate: null, lastDate: null, dates, players: [] as PlayerResult[], warnings: [] as string[] }
  }

  const positions = snapshots.map(readPositions)
  const others = seasonId ? await loadBatches(seasonId) : []
  const tickers = new Set([
    BENCHMARK,
    ...positions.flat().map(p => p.ticker),
    ...others.flatMap(o => o.batches.flatMap(b => b.holdings.map(h => h.ticker))),
  ])
  const quotes = await loadQuotes([...tickers], end, allSnapshots)

  const compositions = positions.map(composition)
  const players: PlayerResult[] = [
    simulate('BOSS', dates, quotes, (_, i) =>
      i === 0 || compositions[i] !== compositions[i - 1] ? bossWeights(snapshots[i], quotes, warnings) : null,
    ),
    simulate('BOSS_FROZEN', dates, quotes, (_, i) =>
      i === 0 ? bossWeights(snapshots[0], quotes, warnings) : null,
    ),
    simulate('SP500', dates, quotes, (_, i) =>
      i === 0 ? [{ ticker: BENCHMARK, market: 'US', weight: 1 }] : null,
    ),
  ]

  for (const { kind, batches } of others) {
    let applied: Batch | undefined
    players.push(
      simulate(kind, dates, quotes, (date, i) => {
        const batch = batches.findLast(b => b.effectiveFrom <= date)
        if (batch && batch !== applied) {
          applied = batch
          return batch.holdings
        }
        return i === 0 ? [{ ticker: CASH, market: 'KR', weight: 1 }] : null
      }),
    )
  }

  return { baseDate: dates[0], lastDate: dates[dates.length - 1], dates, players, warnings: [...warnings] }
}
