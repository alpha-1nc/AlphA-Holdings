import type { AccountType, Currency, OrderSide } from '@/generated/prisma'
import { prisma } from '@/lib/prisma'
import { fillKoreanNames } from '@/lib/decisions/fill-names'
import { marketDay, normalizeTicker, type Market } from '@/lib/market/market-date'

const PROFILE_ID = process.env.SYNC_PROFILE_ID!

/** 체결가가 그날 종가와 이 비율 넘게 다르면 주식 분할로 본다. */
const SPLIT_THRESHOLD = 0.35

interface Group {
  kind: OrderSide
  ticker: string
  date: Date
  accountType: AccountType
  market: Market
  currency: Currency
  quantity: number
  amount: number
}

async function groupTransactions() {
  const transactions = await prisma.transaction.findMany({
    where: { profileId: PROFILE_ID, filledQuantity: { gt: 0 }, currency: { in: ['USD', 'KRW'] } },
  })

  const groups = new Map<string, Group>()
  for (const t of transactions) {
    const price = t.avgFilledPrice ?? t.price
    if (price === null) continue

    const market: Market = t.currency === 'USD' ? 'US' : 'KR'
    const ticker = normalizeTicker(t.ticker)
    const date = marketDay(t.filledAt ?? t.orderedAt, market)
    const key = `${t.side}|${ticker}|${date.getTime()}|${t.accountType}`
    const group = groups.get(key) ?? {
      kind: t.side,
      ticker,
      date,
      accountType: t.accountType,
      market,
      currency: t.currency,
      quantity: 0,
      amount: 0,
    }
    group.quantity += t.filledQuantity!
    group.amount += t.filledQuantity! * price
    groups.set(key, group)
  }
  return [...groups.values()]
}

export async function latestClose(ticker: string, date: { equals?: Date; lte?: Date; lt?: Date }) {
  const price = await prisma.dailyPrice.findFirst({
    where: { ticker, date },
    orderBy: { date: 'desc' },
    select: { close: true },
  })
  return price?.close ?? null
}

/** 판단 날짜의 SPY 종가. KR은 그 날짜에 끝나지 않은 미국 장을 뺀다. */
export function spyCloseAt(date: Date, market: Market) {
  return latestClose('SPY', market === 'US' ? { lte: date } : { lt: date })
}

/** 가격이 그날 종가와 크게 다르면 분할로 보고 종가를 쓴다. */
export async function adjustForSplit(price: number, ticker: string, date: Date, market: Market) {
  const close = await latestClose(ticker, market === 'US' ? { lte: date } : { equals: date })
  if (close !== null && Math.abs(price - close) > close * SPLIT_THRESHOLD) {
    return { startPrice: close, priceEstimated: true }
  }
  return { startPrice: price, priceEstimated: false }
}

/** Transaction에서 BUY·SELL 판단 기록을 만든다. 다시 실행해도 결과가 같다. */
export async function buildDecisions(extraNames?: Map<string, string>) {
  const holdings = await prisma.holding.findMany({
    where: { profileId: PROFILE_ID },
    select: { ticker: true, name: true },
    orderBy: { syncedAt: 'asc' },
  })
  const holdingNames = new Map<string, string>()
  for (const h of holdings) {
    if (h.name) holdingNames.set(normalizeTicker(h.ticker), h.name)
  }

  const counts = { BUY: 0, SELL: 0, priceEstimated: 0 }

  for (const group of await groupTransactions()) {
    const { kind, ticker, date, accountType, market, currency, quantity } = group

    const { startPrice, priceEstimated } = await adjustForSplit(group.amount / quantity, ticker, date, market)

    const spyPrice = await spyCloseAt(date, market)
    // 이름을 못 찾으면 name을 넣지 않아 기존 이름을 유지한다.
    const name = holdingNames.get(ticker) ?? extraNames?.get(ticker)
    const values = { ...(name ? { name } : {}), startPrice, priceEstimated, spyPrice, quantity }

    await prisma.decision.upsert({
      where: { kind_ticker_date_accountType: { kind, ticker, date, accountType } },
      create: { kind, ticker, date, accountType, market, currency, ...values },
      update: values,
    })

    counts[kind]++
    if (priceEstimated) counts.priceEstimated++
  }

  console.log(`[decisions] 매수 ${counts.BUY}건, 매도 ${counts.SELL}건, 추정가 ${counts.priceEstimated}건`)
  await fillKoreanNames()
  return counts
}
