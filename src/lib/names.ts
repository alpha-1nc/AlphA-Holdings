import { prisma } from '@/lib/prisma'
import { normalizeTicker } from '@/lib/market/market-date'
import { getTickerMetadata } from '@/lib/ticker-metadata'

/**
 * 화면에 쓰는 종목 이름. 판단 기록 → 보유 → 관심종목 → (AI 선수 종목) → 메타데이터 → 티커 순.
 * AI 선수만 고른 종목은 앞의 셋에 이름이 없어 선수 종목의 이름을 뒤에 둔다.
 */
export async function loadNames(): Promise<(ticker: string) => string> {
  const [decisions, holdings, watchlist, positions] = await Promise.all([
    prisma.decision.findMany({ where: { name: { not: null } }, select: { ticker: true, name: true }, orderBy: { date: 'desc' } }),
    prisma.holding.findMany({ where: { name: { not: null } }, select: { ticker: true, name: true }, orderBy: { syncedAt: 'desc' } }),
    prisma.watchlistItem.findMany({ select: { ticker: true, companyName: true } }),
    prisma.playerPosition.findMany({ where: { name: { not: null } }, select: { ticker: true, name: true }, orderBy: { effectiveFrom: 'desc' } }),
  ])

  const names = new Map<string, string>()
  const add = (rawTicker: string, name: string | null) => {
    const ticker = normalizeTicker(rawTicker)
    if (name && !names.has(ticker)) names.set(ticker, name)
  }
  decisions.forEach(d => add(d.ticker, d.name))
  holdings.forEach(h => add(h.ticker, h.name))
  watchlist.forEach(w => add(w.ticker, w.companyName))
  positions.forEach(p => add(p.ticker, p.name))

  return ticker => names.get(ticker) ?? getTickerMetadata(ticker)?.name ?? ticker
}
