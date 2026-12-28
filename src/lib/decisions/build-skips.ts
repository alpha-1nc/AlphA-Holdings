import type { Currency } from '@/generated/prisma'
import { prisma } from '@/lib/prisma'
import { adjustForSplit, latestClose, spyCloseAt } from '@/lib/decisions/build-decisions'
import { guessMarket, marketDay, normalizeTicker, type Market } from '@/lib/market/market-date'

const DAY_MS = 24 * 60 * 60 * 1000
const KIND = 'SKIP'
const ACCOUNT = 'NONE'

const earliest = (...dates: (Date | null | undefined)[]) =>
  dates.filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0] ?? null

/**
 * 동기화 프로필의 관심종목(지운 것 포함)으로 SKIP 판단을 만든다. 다시 실행해도 결과가 같다.
 * reason, score3m, score1y는 바꾸지 않는다.
 */
export async function buildSkips(): Promise<number> {
  const profile = await prisma.profile.findUnique({
    where: { id: process.env.SYNC_PROFILE_ID! },
    select: { label: true },
  })
  if (!profile) throw new Error('SYNC_PROFILE_ID에 해당하는 Profile이 없음')

  const [items, buys, skips] = await Promise.all([
    prisma.watchlistItem.findMany({ where: { profileId: profile.label }, orderBy: { addedAt: 'asc' } }),
    prisma.decision.findMany({ where: { kind: 'BUY' }, select: { ticker: true, date: true }, orderBy: { date: 'asc' } }),
    prisma.decision.findMany({ where: { kind: KIND }, select: { id: true, ticker: true, date: true, closedAt: true } }),
  ])

  // 같은 종목이 여러 줄이면 지우지 않은 것, 그다음 최근에 더한 것을 지금 후보로 본다.
  const current = new Map<string, (typeof items)[number]>()
  for (const item of items) {
    const ticker = normalizeTicker(item.ticker)
    const previous = current.get(ticker)
    if (!previous || !item.removedAt || previous.removedAt) current.set(ticker, item)
  }

  let count = 0
  for (const [ticker, item] of current) {
    if (ticker === 'CASH' || item.addedCurrency === 'JPY') continue
    const market: Market =
      item.addedCurrency === 'USD' ? 'US' : item.addedCurrency === 'KRW' ? 'KR' : guessMarket(ticker)
    const date = marketDay(item.addedAt, market)
    const bought = buys.filter(b => b.ticker === ticker)

    // 다시 추가했으면 앞선 SKIP은 새로 추가한 날짜로 닫는다.
    for (const old of skips) {
      if (old.ticker !== ticker || old.closedAt || old.date.getTime() === date.getTime()) continue
      const closedAt = earliest(date, bought.find(b => b.date > old.date)?.date)
      await prisma.decision.update({ where: { id: old.id }, data: { closedAt } })
    }

    const where = { kind: KIND, ticker, date, accountType: ACCOUNT }
    const quickRemoval = item.removedAt && item.removedAt.getTime() - item.addedAt.getTime() < DAY_MS
    if (quickRemoval || bought.some(b => b.date.getTime() === date.getTime())) {
      await prisma.decision.deleteMany({ where })
      continue
    }

    const basePrice = item.addedPrice ?? (await latestClose(ticker, { lte: date }))
    if (basePrice === null) continue

    const values = {
      name: item.companyName,
      ...(await adjustForSplit(basePrice, ticker, date, market)),
      spyPrice: await spyCloseAt(date, market),
      closedAt: earliest(
        bought.find(b => b.date > date)?.date,
        item.removedAt ? marketDay(item.removedAt, market) : null,
      ),
    }
    const currency: Currency = market === 'US' ? 'USD' : 'KRW'
    await prisma.decision.upsert({
      where: { kind_ticker_date_accountType: where },
      create: { ...where, market, currency, ...values },
      update: { market, currency, ...values },
    })
    count++
  }

  console.log(`[decisions] 안 삼 ${count}건`)
  return count
}
