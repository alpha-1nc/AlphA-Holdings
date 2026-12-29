import { NextResponse } from 'next/server'
import type { Prisma } from '@/generated/prisma'
import { prisma } from '@/lib/prisma'
import { collectOrders } from '@/lib/broker/collect-orders'
import { sanitizeError } from '@/lib/broker/sync-engine'
import { collectPrices } from '@/lib/market/collect-prices'
import { normalizeTicker } from '@/lib/market/market-date'
import { updateDecisions } from '@/lib/decisions/update-decisions'
import { checkCronSecret } from '@/lib/cron-secret'
import { acquireJobLock, releaseJobLock } from '@/lib/job-lock'
import { kstDateKey } from '@/lib/kst-date'
import { clearViewCache } from '@/lib/view-cache'

const PROFILE_ID = process.env.SYNC_PROFILE_ID!

const RESTORE_DATES = ['2026-10-18', '2026-11-09', '2026-11-27']

// POST /api/backfill — 과거 체결·종가·판단 기록을 채우고 빠진 일별 스냅샷을 복원한다.
// 요청 헤더 x-cron-secret = CRON_SECRET 필요.
export async function POST(request: Request) {
  const denied = checkCronSecret(request)
  if (denied) return denied

  if (!acquireJobLock()) {
    return NextResponse.json({ ok: false, error: '이미 실행 중' }, { status: 409 })
  }

  try {
    const orders = await collectOrders({ full: true })
    const prices = await collectPrices({ full: true })
    const { decisions, skips, fxRates, scores } = await updateDecisions(orders.names)
    const restoredDates = await restoreSnapshots()

    return NextResponse.json({
      accounts: await summarizeAccounts(),
      kisWarnings: orders.warnings,
      prices,
      decisions,
      skips,
      fxRates,
      scores,
      restoredDates,
    })
  } catch (e) {
    console.error('[backfill] 실패:', sanitizeError(e))
    return NextResponse.json({ ok: false, error: sanitizeError(e) }, { status: 500 })
  } finally {
    clearViewCache()
    releaseJobLock()
  }
}

/** 계좌별 저장된 체결의 매수·매도 건수와 가장 이른 날짜(한국 날짜) */
async function summarizeAccounts() {
  const transactions = await prisma.transaction.findMany({
    where: { profileId: PROFILE_ID },
    select: { accountType: true, side: true, orderedAt: true, filledAt: true },
  })
  const accounts: Record<string, { buy: number; sell: number; earliest: string }> = {}
  for (const t of transactions) {
    const day = kstDateKey(t.filledAt ?? t.orderedAt)
    const account = (accounts[t.accountType] ??= { buy: 0, sell: 0, earliest: day })
    if (t.side === 'BUY') account.buy++
    else account.sell++
    if (day < account.earliest) account.earliest = day
  }
  return accounts
}

/** 바로 앞 DAILY의 수량·환율에 그날 종가를 적용해 빠진 날을 만든다. WEEKLY는 건드리지 않는다. */
async function restoreSnapshots() {
  const restored: string[] = []

  for (const key of RESTORE_DATES) {
    const date = new Date(`${key}T00:00:00.000Z`)
    const exists = await prisma.portfolioSnapshot.findUnique({
      where: { profileId_date_snapshotKind: { profileId: PROFILE_ID, date, snapshotKind: 'DAILY' } },
      select: { id: true },
    })
    if (exists) continue

    const previous = await prisma.portfolioSnapshot.findFirst({
      where: { profileId: PROFILE_ID, snapshotKind: 'DAILY', date: { lt: date } },
      orderBy: { date: 'desc' },
    })
    if (!previous || !Array.isArray(previous.positions)) continue

    const positions: Prisma.JsonObject[] = []
    let totalKrw = 0
    for (const raw of previous.positions) {
      const position = await revalue(raw as Prisma.JsonObject, date, previous.usdRate)
      totalKrw += Number(position.marketValueKrw ?? 0)
      positions.push(position)
    }

    await prisma.portfolioSnapshot.create({
      data: {
        profileId: PROFILE_ID,
        date,
        snapshotKind: 'DAILY',
        totalValueKrw: totalKrw,
        totalAssetKrw: totalKrw,
        netCashFlowKrw: previous.netCashFlowKrw,
        usdRate: previous.usdRate,
        positions,
      },
    })
    restored.push(key)
  }

  return restored
}

/** US는 그날 미만, KR은 그날 이하의 최근 종가. 종가가 없거나 수량이 0이면 앞 값 유지. */
async function revalue(
  position: Prisma.JsonObject,
  date: Date,
  usdRate: number | null,
): Promise<Prisma.JsonObject> {
  const next: Prisma.JsonObject = {
    ...position,
    profitLoss: null,
    profitLossKrw: null,
    profitLossRate: null,
    restored: true,
  }

  const { ticker, currency, accountType } = position
  const quantity = Number(position.quantity ?? 0)
  if (quantity === 0 || accountType === 'CASH' || typeof ticker !== 'string') return next
  if (currency !== 'KRW' && (currency !== 'USD' || usdRate === null)) return next

  const price = await prisma.dailyPrice.findFirst({
    where: { ticker: normalizeTicker(ticker), date: currency === 'USD' ? { lt: date } : { lte: date } },
    orderBy: { date: 'desc' },
    select: { close: true },
  })
  if (!price) return next

  const marketValue = price.close * quantity
  next.lastPrice = price.close
  next.marketValue = marketValue
  next.marketValueKrw = currency === 'USD' ? marketValue * usdRate! : marketValue
  return next
}
