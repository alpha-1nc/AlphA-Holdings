import { prisma } from '@/lib/prisma'
import { kstDayStart } from '@/lib/kst-date'
import { KIS_KEY_EXPIRY, KIS_KEY_EXPIRY_WARN_DAYS } from '@/lib/broker/kis-key-expiry'
import { guessMarket, marketDay, normalizeTicker, type Market } from '@/lib/market/market-date'
import { findSyncWatchlist } from '@/lib/watchlist'
import { AI_WHERE } from './players'
import { playersNeedingReview } from './review'
import { SEASON } from './season'
import { standings, toSeries } from './view'

const DAY_MS = 24 * 60 * 60 * 1000

export interface AdminData {
  /** registered는 종목을 등록한 AI 선수 수, review는 점검이 필요한 수 */
  ai: { registered: number; review: number }
  candidates: { id: string; ticker: string; name: string; addedAt: string; change: number | null }[]
  past: { name: string; ranking: { name: string; rank: number; ret: number }[] }[]
  brokers: {
    label: string
    lastOk: string | null
    failed: boolean
    expiry: { date: string; daysLeft: number; soon: boolean } | null
  }[]
}

async function loadAiSummary(): Promise<AdminData['ai']> {
  const [registered, needing] = await Promise.all([
    prisma.leaguePlayer.count({ where: { season: { name: SEASON.name }, ...AI_WHERE, positions: { some: {} } } }),
    playersNeedingReview(),
  ])
  return { registered, review: needing.length }
}

export async function loadCandidates(): Promise<AdminData['candidates']> {
  const items = await findSyncWatchlist()
  return Promise.all(
    items.reverse().map(async item => {
      const ticker = normalizeTicker(item.ticker)
      const market: Market =
        item.addedCurrency === 'USD' ? 'US' : item.addedCurrency === 'KRW' ? 'KR' : guessMarket(ticker)
      const addedDay = marketDay(item.addedAt, market)
      const latest = (date: { gte: Date } | { lte: Date }) =>
        prisma.dailyPrice.findFirst({
          where: { ticker, date },
          orderBy: { date: 'desc' },
          select: { close: true },
        })
      // 기준 가격이 없는 옛 종목은 더한 날까지의 마지막 종가를 쓴다.
      const base = item.addedPrice ?? (await latest({ lte: addedDay }))?.close
      // 더한 날 이후의 종가가 있어야 "더한 뒤"라고 할 수 있다.
      const price = base ? await latest({ gte: addedDay }) : null
      const change = base && price ? (price.close / base - 1) * 100 : null
      return { id: item.id, ticker, name: item.companyName, addedAt: item.addedAt.toISOString(), change }
    }),
  )
}

export async function loadPast(): Promise<AdminData['past']> {
  const seasons = await prisma.season.findMany({
    where: { endDate: { lt: kstDayStart() } },
    orderBy: { startDate: 'desc' },
    include: { players: { where: { removedAt: null }, include: { days: { select: { date: true, indexValue: true } } } } },
  })
  return seasons.flatMap(season => {
    const { players } = standings(season.players.map(toSeries))
    if (players.length === 0) return []
    const ranking = players.map(p => ({
      name: p.name,
      rank: p.rank,
      ret: p.series.findLast(v => v !== null)! - 100,
    }))
    return [{ name: season.name, ranking }]
  })
}

export async function loadBrokers(): Promise<AdminData['brokers']> {
  const sources = [
    { source: 'TOSS', label: '토스', expiry: null },
    { source: 'KIS', label: '한투 ISA', expiry: KIS_KEY_EXPIRY.KIS },
    { source: 'KIS_PENSION', label: '한투 연금', expiry: KIS_KEY_EXPIRY.KIS_PENSION },
  ]
  const today = kstDayStart().getTime()

  return Promise.all(
    sources.map(async ({ source, label, expiry }) => {
      const [latest, ok] = await Promise.all([
        prisma.syncLog.findFirst({ where: { source }, orderBy: { runAt: 'desc' }, select: { ok: true } }),
        prisma.syncLog.findFirst({ where: { source, ok: true }, orderBy: { runAt: 'desc' }, select: { runAt: true } }),
      ])
      const daysLeft = expiry ? Math.round((new Date(`${expiry}T00:00:00.000Z`).getTime() - today) / DAY_MS) : 0
      return {
        label,
        lastOk: ok?.runAt.toISOString() ?? null,
        failed: latest?.ok === false,
        expiry: expiry ? { date: expiry, daysLeft, soon: daysLeft <= KIS_KEY_EXPIRY_WARN_DAYS } : null,
      }
    }),
  )
}

export async function getAdminData(): Promise<AdminData> {
  const [ai, candidates, past, brokers] = await Promise.all([loadAiSummary(), loadCandidates(), loadPast(), loadBrokers()])
  return { ai, candidates, past, brokers }
}
