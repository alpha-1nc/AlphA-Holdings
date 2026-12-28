import { prisma } from '@/lib/prisma'
import { kstDayStart } from '@/lib/kst-date'
import { marketDay } from './market-date'

const PROFILE_ID = process.env.SYNC_PROFILE_ID!

/** DailyPrice에 원/달러 환율을 담는 티커. market은 US, currency는 KRW */
export const FX_TICKER = 'USDKRW'

const DAY_MS = 24 * 60 * 60 * 1000
/** 긴 기간은 듬성듬성 올 수 있어 나눠 받는다. */
const CHUNK_DAYS = 90

const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS)
const dayKey = (date: Date) => date.toISOString().slice(0, 10)

async function findStart(): Promise<Date | null> {
  const last = await prisma.dailyPrice.findFirst({
    where: { ticker: FX_TICKER },
    orderBy: { date: 'desc' },
    select: { date: true },
  })
  if (last) return addDays(last.date, 1)

  const transactions = await prisma.transaction.findMany({
    where: { profileId: PROFILE_ID },
    select: { currency: true, orderedAt: true, filledAt: true },
  })
  let first: Date | null = null
  for (const t of transactions) {
    const day = marketDay(t.filledAt ?? t.orderedAt, t.currency === 'USD' ? 'US' : 'KR')
    if (!first || day < first) first = day
  }
  return first ? addDays(first, -7) : null
}

/** 형식이 다르거나 값이 0 이하이면 오류 */
async function fetchRates(from: string, to: string) {
  const res = await fetch(`https://api.frankfurter.dev/v1/${from}..${to}?base=USD&symbols=KRW`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw new Error(`환율 조회 실패: HTTP ${res.status}`)
  const rates: unknown = (await res.json())?.rates
  if (!rates || typeof rates !== 'object' || Array.isArray(rates)) throw new Error('환율 응답 형식이 다름')

  return Object.entries(rates).map(([day, value]) => {
    const rate: unknown = (value as { KRW?: unknown } | null)?.KRW
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
      throw new Error(`환율 값이 올바르지 않음: ${day}`)
    }
    return { day, rate }
  })
}

/** 저장된 마지막 날짜 다음 날부터 어제까지 받는다. 오늘 값은 바뀔 수 있어 저장하지 않는다. */
export async function collectFx(): Promise<number> {
  let from = await findStart()
  const end = addDays(kstDayStart(), -1)
  let count = 0

  while (from && from <= end) {
    const chunkEnd = addDays(from, CHUNK_DAYS - 1)
    const to = chunkEnd < end ? chunkEnd : end
    const [first, last] = [dayKey(from), dayKey(to)]
    // 요청 범위 앞의 영업일이 함께 올 수 있다.
    const rows = (await fetchRates(first, last))
      .filter(r => r.day >= first && r.day <= last)
      .map(r => ({
        ticker: FX_TICKER,
        market: 'US',
        date: new Date(`${r.day}T00:00:00.000Z`),
        close: r.rate,
        currency: 'KRW' as const,
      }))
    if (rows.length > 0) await prisma.dailyPrice.createMany({ data: rows })
    count += rows.length
    from = addDays(to, 1)
  }

  console.log(`[fx] 환율 ${count}건`)
  return count
}
