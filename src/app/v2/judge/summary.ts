import { evaluateNow, loadPriceBook } from '@/lib/decisions/score'
import { loadNames } from '@/lib/names'
import { prisma } from '@/lib/prisma'

import { KINDS, type KindKey } from './kinds'

export interface StockRow {
  ticker: string
  name: string
  /** 점수가 있는 판단 수 */
  count: number
  wins: number
  /** 판단 한 번의 평균 점수. 모두 없으면 null */
  average: number | null
}

export interface Group {
  count: number
  wins: number
  stocks: StockRow[]
}

export interface Summary {
  /** 판단이 있는 해. 최신이 앞 */
  years: string[]
  groups: Record<string, Record<KindKey, Group>>
}

type Scored = { ticker: string; kind: string; year: string; score: number | null }

/** decisions는 최신순이어야 한다. 그 순서가 종목 순서가 된다. */
function group(decisions: Scored[], nameOf: (ticker: string) => string): Group {
  const stocks = new Map<string, number[]>()
  for (const { ticker, score } of decisions) {
    const scores = stocks.get(ticker) ?? []
    if (score !== null) scores.push(score)
    stocks.set(ticker, scores)
  }

  const rows = [...stocks].map(([ticker, scores]) => ({
    ticker,
    name: nameOf(ticker),
    count: scores.length,
    wins: scores.filter(s => s > 0).length,
    average: scores.length > 0 ? scores.reduce((sum, s) => sum + s, 0) / scores.length : null,
  }))
  return {
    count: rows.reduce((sum, r) => sum + r.count, 0),
    wins: rows.reduce((sum, r) => sum + r.wins, 0),
    stocks: [...rows.filter(r => r.average !== null), ...rows.filter(r => r.average === null)],
  }
}

export async function loadSummary(): Promise<Summary> {
  const decisions = await prisma.decision.findMany({ orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] })
  const [book, nameOf] = await Promise.all([loadPriceBook(decisions.map(d => d.ticker)), loadNames()])
  const now = new Date()
  const scored: Scored[] = decisions.map(d => ({
    ticker: d.ticker,
    kind: d.kind.toLowerCase(),
    year: String(d.date.getUTCFullYear()),
    score: evaluateNow(d, book, now).score,
  }))

  const years = [...new Set(scored.map(d => d.year))]
  const groups = Object.fromEntries(
    years.map(year => {
      const inYear = scored.filter(d => d.year === year)
      const byKind = KINDS.map(({ key }) => [
        key,
        group(key === 'all' ? inYear : inYear.filter(d => d.kind === key), nameOf),
      ])
      return [year, Object.fromEntries(byKind) as Record<KindKey, Group>]
    }),
  )
  return { years, groups }
}
