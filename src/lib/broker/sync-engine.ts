import type { AccountType } from '@/generated/prisma'
import { prisma } from '@/lib/prisma'
import {
  computeBrokerCostBasisMetrics,
  holdingProfitLossKrw,
} from '@/lib/profit'
import { kstDateKey, kstDayStart, kstWeekMonday } from '@/lib/kst-date'
import { getTossAccounts, getTossHoldings, getTossExchangeRate } from './toss-client'
import { getKisHoldings, isKisPensionConfigured, type KisAccount } from './kis-client'
import { normalizeTicker } from '@/lib/market/market-date'

const PROFILE_ID = process.env.SYNC_PROFILE_ID!

export type SyncTrigger = 'CRON' | 'MANUAL'
export type SyncSource =
  | 'TOSS'
  | 'KIS'
  | 'KIS_PENSION'
  | 'ORDERS'
  | 'PRICES'
  | 'DECISIONS'
  | 'DAILY'
  | 'LEAGUE'

/** 토큰·키가 섞일 수 있는 부분을 가린다. */
export function sanitizeError(error: unknown): string {
  let message = error instanceof Error ? error.message : String(error)
  const secrets = [
    process.env.TOSS_CLIENT_ID,
    process.env.TOSS_CLIENT_SECRET,
    process.env.KIS_APP_KEY,
    process.env.KIS_APP_SECRET,
    process.env.KIS_CANO,
    process.env.KIS_PENSION_APP_KEY,
    process.env.KIS_PENSION_APP_SECRET,
    process.env.KIS_PENSION_CANO,
    process.env.CRON_SECRET,
  ]
  for (const secret of secrets) {
    if (secret) message = message.replaceAll(secret, '[REDACTED]')
  }
  return message.replace(/[A-Za-z0-9._~+\/=-]{32,}/g, '[REDACTED]').slice(-1000)
}

/** 동기화 결과 기록. 저장에 실패해도 호출자는 계속 진행한다. */
export async function writeSyncLog(trigger: SyncTrigger, source: SyncSource, error?: unknown) {
  try {
    await prisma.syncLog.create({
      data: {
        dateKey: kstDateKey(),
        trigger,
        source,
        ok: error === undefined,
        error: error === undefined ? null : sanitizeError(error),
      },
    })
  } catch (logError) {
    console.error('[sync] SyncLog 저장 실패:', sanitizeError(logError))
  }
}

async function withSyncLog<T>(trigger: SyncTrigger, source: SyncSource, run: () => Promise<T>): Promise<T> {
  try {
    const result = await run()
    await writeSyncLog(trigger, source)
    return result
  } catch (error) {
    await writeSyncLog(trigger, source, error)
    throw error
  }
}

/**
 * 증권사 응답에 없는(전부 판) 종목 삭제. MANUAL은 대상이 아니다.
 * 삭제와 빈 응답 보호는 source + accountTypes 단위 안에서만 한다.
 */
async function removeSoldHoldings(
  source: 'TOSS' | 'KIS',
  accountTypes: AccountType[],
  held: { accountType: string; ticker: string }[],
) {
  const existing = await prisma.holding.findMany({
    where: { profileId: PROFILE_ID, source, accountType: { in: accountTypes } },
    select: { id: true, accountType: true, ticker: true },
  })
  if (existing.length === 0) return

  if (held.length === 0) {
    throw new Error(`${source} ${accountTypes.join('/')} 응답에 종목이 없음: DB의 ${existing.length}종목을 삭제하지 않고 중단`)
  }

  const heldKeys = new Set(held.map(h => `${h.accountType}:${h.ticker}`))
  const soldIds = existing
    .filter(h => !heldKeys.has(`${h.accountType}:${h.ticker}`))
    .map(h => h.id)
  if (soldIds.length === 0) return

  await prisma.holding.deleteMany({ where: { id: { in: soldIds } } })
  console.log(`[sync] ${source} ${accountTypes.join('/')} 전량 매도 ${soldIds.length}종목 삭제`)
}

export async function syncHoldings(trigger: SyncTrigger = 'MANUAL') {
  console.log('[sync] 동기화 시작')
  const { usdRate, tossCount } = await withSyncLog(trigger, 'TOSS', syncTossHoldings)
  const kisCount = await withSyncLog(trigger, 'KIS', () => syncKisHoldings('ISA'))
  const pensionCount = isKisPensionConfigured()
    ? await withSyncLog(trigger, 'KIS_PENSION', () => syncKisHoldings('PENSION'))
    : 0

  console.log('[sync] 동기화 완료')
  return { tossCount, kisCount, pensionCount, usdRate }
}

async function syncTossHoldings() {
  const usdRate = await getTossExchangeRate()
  console.log(`[sync] 환율: 1 USD = ${usdRate} KRW`)

  // ── 1) 토스 holdings 동기화 ──────────────────────────────
  const accounts = await getTossAccounts()
  const mainAccount = accounts[0] // 종합매매 계좌 (KR+US 통합)

  if (!mainAccount) throw new Error('토스 계좌를 찾을 수 없음')

  const tossData = await getTossHoldings(mainAccount.accountSeq)
  if (!Array.isArray(tossData?.items)) throw new Error('토스 응답의 종목 목록이 배열이 아님')
  const tossItems: any[] = tossData.items

  for (const item of tossItems) {
    const isKr = item.marketCountry === 'KR'
    const currency = isKr ? 'KRW' : 'USD'
    const marketValueKrw = isKr
      ? parseFloat(item.marketValue.amount)
      : parseFloat(item.marketValue.amount) * usdRate

    await prisma.holding.upsert({
      where: {
        profileId_source_accountType_ticker: {
          profileId: PROFILE_ID,
          source: 'TOSS',
          accountType: isKr ? 'KR_DIRECT' : 'US_DIRECT',
          ticker: item.symbol,
        },
      },
      create: {
        profileId: PROFILE_ID,
        source: 'TOSS',
        accountType: isKr ? 'KR_DIRECT' : 'US_DIRECT',
        ticker: item.symbol,
        name: item.name,
        marketCountry: item.marketCountry,
        currency,
        quantity: parseFloat(item.quantity),
        avgPrice: parseFloat(item.averagePurchasePrice),
        lastPrice: parseFloat(item.lastPrice),
        marketValue: parseFloat(item.marketValue.amount),
        marketValueKrw,
        profitLoss: parseFloat(item.profitLoss.amount),
        profitLossRate: parseFloat(item.profitLoss.rate),
        dailyProfitLoss: parseFloat(item.dailyProfitLoss.amount),
        syncedAt: new Date(),
      },
      update: {
        name: item.name,
        quantity: parseFloat(item.quantity),
        avgPrice: parseFloat(item.averagePurchasePrice),
        lastPrice: parseFloat(item.lastPrice),
        marketValue: parseFloat(item.marketValue.amount),
        marketValueKrw,
        profitLoss: parseFloat(item.profitLoss.amount),
        profitLossRate: parseFloat(item.profitLoss.rate),
        dailyProfitLoss: parseFloat(item.dailyProfitLoss.amount),
        syncedAt: new Date(),
      },
    })
  }
  await removeSoldHoldings(
    'TOSS',
    ['US_DIRECT', 'KR_DIRECT'],
    tossItems.map(item => ({
      accountType: item.marketCountry === 'KR' ? 'KR_DIRECT' : 'US_DIRECT',
      ticker: item.symbol,
    })),
  )
  console.log(`[sync] 토스 ${tossItems.length}종목 완료`)

  return { usdRate, tossCount: tossItems.length }
}

// ── 2) KIS 동기화 (ISA · 연금) ───────────────────────────
async function syncKisHoldings(account: KisAccount) {
  const { holdings: kisItems } = await getKisHoldings(account)
  if (!Array.isArray(kisItems)) throw new Error('KIS 응답의 종목 목록이 배열이 아님')

  const heldItems = kisItems.filter(item => item.pdno && parseFloat(item.hldg_qty) !== 0)

  for (const item of heldItems) {
    const quantity = parseFloat(item.hldg_qty)
    const marketValue = parseFloat(item.evlu_amt)
    // KIS: bfdy_cprs_icdc = 전일 대비 주당 등락 → 보유수량 곱하면 일간 평가손익(원)
    const dailyProfitLoss =
      parseFloat(item.bfdy_cprs_icdc || '0') * quantity
    await prisma.holding.upsert({
      where: {
        profileId_source_accountType_ticker: {
          profileId: PROFILE_ID,
          source: 'KIS',
          accountType: account,
          ticker: item.pdno,
        },
      },
      create: {
        profileId: PROFILE_ID,
        source: 'KIS',
        accountType: account,
        ticker: item.pdno,
        name: item.prdt_name,
        marketCountry: 'KR',
        currency: 'KRW',
        quantity,
        avgPrice: parseFloat(item.pchs_avg_pric),
        lastPrice: parseFloat(item.prpr),
        marketValue,
        marketValueKrw: marketValue,
        profitLoss: parseFloat(item.evlu_pfls_amt),
        profitLossRate: parseFloat(item.evlu_pfls_rt) / 100,
        dailyProfitLoss,
        syncedAt: new Date(),
      },
      update: {
        name: item.prdt_name,
        quantity,
        avgPrice: parseFloat(item.pchs_avg_pric),
        lastPrice: parseFloat(item.prpr),
        marketValue,
        marketValueKrw: marketValue,
        profitLoss: parseFloat(item.evlu_pfls_amt),
        profitLossRate: parseFloat(item.evlu_pfls_rt) / 100,
        dailyProfitLoss,
        syncedAt: new Date(),
      },
    })
  }
  await removeSoldHoldings(
    'KIS',
    [account],
    heldItems.map(item => ({ accountType: account, ticker: item.pdno })),
  )
  if (account === 'PENSION') {
    await removeDuplicatedManualPension(heldItems.map(item => item.pdno))
  }
  console.log(`[sync] KIS ${account} ${kisItems.length}종목 완료`)

  return kisItems.length
}

/** 한투에서 들어온 연금 종목의 수동 입력분 삭제 (이중 합산 방지) */
async function removeDuplicatedManualPension(kisTickers: string[]) {
  const manual = await prisma.holding.findMany({
    where: { profileId: PROFILE_ID, source: 'MANUAL', accountType: 'PENSION' },
    select: { id: true, ticker: true },
  })
  const held = new Set(kisTickers.map(normalizeTicker))
  const duplicated = manual.filter(h => held.has(normalizeTicker(h.ticker)))
  const remaining = manual.filter(h => !held.has(normalizeTicker(h.ticker)))

  if (duplicated.length > 0) {
    await prisma.holding.deleteMany({ where: { id: { in: duplicated.map(h => h.id) } } })
    console.log(`[sync] 연금 수동 입력 ${duplicated.length}종목 삭제 (한투 연동분과 중복)`)
  }
  if (remaining.length > 0) {
    console.warn(`[sync] 한투 응답에 없는 연금 수동 종목 유지: ${remaining.map(h => h.ticker).join(', ')}`)
  }
}

/** 보유 평가금 합 + 현금(가능 시). 현재 브로커 API에 예수금 미연동 → 평가금만. */
function computeTotalAssetKrw(holdings: Awaited<ReturnType<typeof prisma.holding.findMany>>): number {
  const { totalValueKrw } = computeBrokerCostBasisMetrics(holdings)
  // TODO: 토스/KIS 예수금·현금 API 연동 시 cashKrw 합산
  const cashKrw = 0
  return totalValueKrw + cashKrw
}

/** 현재 Holding 기준 일별·주간 스냅샷 적재 (한국 날짜) */
export async function recordDailySnapshot(usdRate: number) {
  const now = new Date()
  const today = kstDayStart(now)

  const holdings = await prisma.holding.findMany({ where: { profileId: PROFILE_ID } })
  const { totalValueKrw, totalPurchaseCostKrw } = computeBrokerCostBasisMetrics(holdings)
  const totalAssetKrw = computeTotalAssetKrw(holdings)

  // netCashFlowKrw = 매입원가 합 (실시간 수익률 분모와 동일 원천)
  const netCashFlowKrw = totalPurchaseCostKrw

  const positions = holdings.map(h => ({
    ticker: h.ticker,
    source: h.source,
    accountType: h.accountType,
    currency: h.currency,
    quantity: h.quantity,
    lastPrice: h.lastPrice,
    marketValue: h.marketValue,
    marketValueKrw: h.marketValueKrw,
    profitLoss: h.profitLoss,
    profitLossKrw: holdingProfitLossKrw(h),
    profitLossRate: h.profitLossRate,
  }))

  await prisma.portfolioSnapshot.upsert({
    where: {
      profileId_date_snapshotKind: {
        profileId: PROFILE_ID,
        date: today,
        snapshotKind: 'DAILY',
      },
    },
    create: {
      profileId: PROFILE_ID,
      date: today,
      snapshotKind: 'DAILY',
      totalValueKrw,
      totalAssetKrw,
      netCashFlowKrw,
      usdRate,
      positions,
    },
    update: {
      totalValueKrw,
      totalAssetKrw,
      netCashFlowKrw,
      usdRate,
      positions,
      syncedAt: new Date(),
    },
  })

  console.log(`[sync] 일별 스냅샷: ${today.toISOString().slice(0, 10)}, 총 ${Math.round(totalValueKrw / 10000)}만원`)

  const weekMonday = kstWeekMonday(now)
  await prisma.portfolioSnapshot.upsert({
    where: {
      profileId_date_snapshotKind: {
        profileId: PROFILE_ID,
        date: weekMonday,
        snapshotKind: 'WEEKLY',
      },
    },
    create: {
      profileId: PROFILE_ID,
      date: weekMonday,
      snapshotKind: 'WEEKLY',
      totalValueKrw,
      totalAssetKrw,
      netCashFlowKrw,
      usdRate,
      positions,
    },
    update: {
      totalValueKrw,
      totalAssetKrw,
      netCashFlowKrw,
      usdRate,
      positions,
      syncedAt: new Date(),
    },
  })

  console.log(
    `[sync] 주간 스냅샷: ${weekMonday.toISOString().slice(0, 10)} (W), 총자산 ${Math.round(totalAssetKrw / 10000)}만원`,
  )
}
