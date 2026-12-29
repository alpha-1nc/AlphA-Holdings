import type { Prisma } from '@/generated/prisma'
import { prisma } from '@/lib/prisma'
import { kstDayStart } from '@/lib/kst-date'
import { guessMarket, normalizeTicker, type Market } from '@/lib/market/market-date'
import { findSyncWatchlist } from '@/lib/watchlist'
import { compute } from './compute'
import type { PlayerKind } from './players'
import { ensureSeason, SEASON } from './season'

/** 동기화 프로필의 관심종목이 바뀌었으면 오늘부터 적용할 동일 비중 묶음을 만든다. */
async function recordCandidates(playerId: string, today: Date, warnings: string[]) {
  const picks = new Map<string, { ticker: string; name: string | null; market: Market }>()
  for (const item of await findSyncWatchlist()) {
    const ticker = normalizeTicker(item.ticker)
    if (ticker === 'CASH') continue
    if (item.addedCurrency === 'JPY') {
      warnings.push(`후보에서 제외(엔화 종목): ${ticker}`)
      continue
    }
    const market =
      item.addedCurrency === 'USD' ? 'US' : item.addedCurrency === 'KRW' ? 'KR' : guessMarket(ticker)
    // 새 비중을 맞출 종가가 없는 후보를 넣으면 compute() 전체가 실패하므로 여기서 뺀다.
    const price = await prisma.dailyPrice.findFirst({
      where: { ticker, date: market === 'US' ? { lt: today } : { lte: today } },
      orderBy: { date: 'desc' },
      select: { close: true },
    })
    if (!price || !(price.close > 0)) {
      warnings.push(`후보에서 제외(종가 없음): ${ticker}`)
      continue
    }
    picks.set(ticker, { ticker, name: item.companyName, market })
  }

  const latest = await prisma.playerPosition.findFirst({
    where: { playerId },
    orderBy: { effectiveFrom: 'desc' },
    select: { effectiveFrom: true },
  })
  const previous = latest
    ? await prisma.playerPosition.findMany({
        where: { playerId, effectiveFrom: latest.effectiveFrom },
        select: { ticker: true },
      })
    : []

  let rows = [...picks.values()].map(p => ({ ...p, weight: 1 / picks.size }))
  if (rows.length === 0) {
    if (!latest) return
    rows = [{ ticker: 'CASH', name: null, market: 'KR', weight: 1 }]
  }

  const before = new Set(previous.map(p => p.ticker))
  if (before.size === rows.length && rows.every(r => before.has(r.ticker))) return

  await prisma.$transaction([
    prisma.playerPosition.deleteMany({ where: { playerId, effectiveFrom: today } }),
    prisma.playerPosition.createMany({ data: rows.map(r => ({ ...r, playerId, effectiveFrom: today })) }),
  ])
}

export async function runLeague() {
  const season = await ensureSeason()
  if (season.status === 'UPCOMING') return { status: season.status }

  const today = kstDayStart()
  const playerIds = new Map(season.players.map(p => [p.kind as PlayerKind, p.id]))
  const warnings: string[] = []

  if (season.status === 'ACTIVE') {
    await recordCandidates(playerIds.get('CANDIDATES')!, today, warnings)
  }

  const result = await compute({
    start: SEASON.startDate,
    end: today > SEASON.endDate ? SEASON.endDate : today,
    seasonId: season.id,
  })
  warnings.push(...result.warnings)

  const upserts = result.players.flatMap(player => {
    const playerId = playerIds.get(player.kind)!
    return player.days.map(({ date, indexValue, contributions }) => {
      const data = { indexValue, contributions: contributions as unknown as Prisma.InputJsonValue }
      return prisma.playerDaily.upsert({
        where: { playerId_date: { playerId, date } },
        create: { playerId, date, ...data },
        update: data,
      })
    })
  })
  await prisma.$transaction(upserts)

  const frozen = result.players.find(p => p.kind === 'BOSS_FROZEN')
  if (frozen && result.baseDate) {
    const playerId = playerIds.get('BOSS_FROZEN')!
    if ((await prisma.playerPosition.count({ where: { playerId } })) === 0) {
      await prisma.playerPosition.createMany({
        data: frozen.days[0].contributions.map(({ ticker, market, weight }) => ({
          playerId,
          effectiveFrom: result.baseDate!,
          ticker,
          market,
          weight,
        })),
      })
    }
  }

  return {
    status: season.status,
    baseDate: result.baseDate,
    lastDate: result.lastDate,
    indexes: Object.fromEntries(result.players.map(p => [p.kind, p.days[p.days.length - 1].indexValue])),
    warnings,
  }
}
