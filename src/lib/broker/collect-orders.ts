import type { Prisma } from '@/generated/prisma'
import { prisma } from '@/lib/prisma'
import { kstDayStart } from '@/lib/kst-date'
import { isKisPensionConfigured, kisGet, type KisAccount } from './kis-client'
import { getKisCredentials } from './kis-token'
import { getTossAccounts, tossGet } from './toss-client'
import { callBroker } from './rate-limit'
import { sanitizeError } from './sync-engine'
import { normalizeTicker } from '@/lib/market/market-date'

const PROFILE_ID = process.env.SYNC_PROFILE_ID!

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_PAGES = 500
const RECENT_DAYS = 14
/** TTTC0081R로 조회하는 최근 구간 */
const KIS_RECENT_DAYS = 90
const KIS_HISTORY_START = new Date('2021-01-01T00:00:00.000Z')

type OrderRow = Prisma.TransactionCreateManyInput

function numberOrNull(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : null
}

export async function collectOrders({ full }: { full: boolean }) {
  let created = await saveNewOrders(await fetchTossOrders(full))
  const warnings: string[] = []
  /** 한투 응답의 종목명 (정규화한 ticker → 이름) */
  const names = new Map<string, string>()

  const accounts: KisAccount[] = isKisPensionConfigured() ? ['ISA', 'PENSION'] : ['ISA']
  for (const account of accounts) {
    const kis = await fetchKisOrders(account, full, names)
    created += await saveNewOrders(kis.rows)
    if (kis.warning) warnings.push(kis.warning)
  }

  console.log(`[orders] 신규 체결 ${created}건`)
  return { created, warnings, names }
}

/** source + accountType + brokerOrderId가 없는 것만 저장 */
async function saveNewOrders(rows: OrderRow[]): Promise<number> {
  if (rows.length === 0) return 0

  const keyOf = (r: { source: string; accountType: string; brokerOrderId?: string | null }) =>
    `${r.source}:${r.accountType}:${r.brokerOrderId}`
  const existing = await prisma.transaction.findMany({
    where: { profileId: PROFILE_ID, source: { in: [...new Set(rows.map(r => r.source))] } },
    select: { source: true, accountType: true, brokerOrderId: true },
  })
  const seen = new Set(existing.map(keyOf))
  const fresh = rows.filter(row => {
    const key = keyOf(row)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  if (fresh.length > 0) await prisma.transaction.createMany({ data: fresh })
  return fresh.length
}

// ── 토스 ──────────────────────────────────────────────────
async function fetchTossOrders(full: boolean): Promise<OrderRow[]> {
  const accounts = await callBroker('TOSS', getTossAccounts)
  const mainAccount = accounts[0]
  if (!mainAccount) throw new Error('토스 계좌를 찾을 수 없음')

  const cutoff = Date.now() - RECENT_DAYS * DAY_MS
  const rows: OrderRow[] = []
  const cursors = new Set<string>()
  let cursor: string | undefined

  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw new Error(`토스 체결 내역이 ${MAX_PAGES}페이지를 넘음`)

    const params: Record<string, string> = { status: 'CLOSED', limit: '20' }
    if (cursor) params.cursor = cursor
    const data = await callBroker('TOSS', () => tossGet('/api/v1/orders', params, mainAccount.accountSeq))
    const orders: any[] = data.result?.orders
    if (!Array.isArray(orders)) throw new Error('토스 응답의 주문 목록이 배열이 아님')

    for (const order of orders) {
      const filledQuantity = numberOrNull(order.execution?.filledQuantity)
      if (filledQuantity === null || filledQuantity <= 0) continue
      if (order.currency !== 'USD' && order.currency !== 'KRW') {
        throw new Error(`토스 주문의 알 수 없는 통화: ${order.currency}`)
      }

      rows.push({
        profileId: PROFILE_ID,
        source: 'TOSS',
        accountType: order.currency === 'USD' ? 'US_DIRECT' : 'KR_DIRECT',
        brokerOrderId: order.orderId,
        ticker: order.symbol,
        side: order.side,
        orderType: order.orderType === 'MARKET' ? 'MARKET' : 'LIMIT',
        quantity: numberOrNull(order.quantity) ?? filledQuantity,
        price: numberOrNull(order.price),
        currency: order.currency,
        status: order.status,
        filledQuantity,
        avgFilledPrice: numberOrNull(order.execution.averageFilledPrice),
        commission: numberOrNull(order.execution.commission),
        tax: numberOrNull(order.execution.tax),
        orderedAt: new Date(order.orderedAt),
        filledAt: order.execution.filledAt ? new Date(order.execution.filledAt) : null,
      })
    }

    if (!data.result.hasNext) break
    if (!full && orders.some(order => new Date(order.orderedAt).getTime() < cutoff)) break

    const next: string = data.result.nextCursor
    if (!next) throw new Error('토스 응답에 다음 cursor가 없음')
    if (cursors.has(next)) throw new Error('토스 체결 내역의 cursor가 반복됨')
    cursors.add(next)
    cursor = next
  }

  return rows
}

// ── 한투 ──────────────────────────────────────────────────
interface KisPeriod {
  trId: 'TTTC0081R' | 'CTSC9215R'
  start: Date
  end: Date
}

function addDays(day: Date, days: number): Date {
  return new Date(day.getTime() + days * DAY_MS)
}

/** 최신 구간부터. 한 구간이 두 tr_id 범위에 걸치지 않는다. */
function kisPeriods(full: boolean): KisPeriod[] {
  const today = kstDayStart()
  if (!full) return [{ trId: 'TTTC0081R', start: addDays(today, -(RECENT_DAYS - 1)), end: today }]

  const recentStart = addDays(today, -(KIS_RECENT_DAYS - 1))
  const periods: KisPeriod[] = [{ trId: 'TTTC0081R', start: recentStart, end: today }]
  for (let end = addDays(recentStart, -1); end >= KIS_HISTORY_START; end = addDays(end, -KIS_RECENT_DAYS)) {
    const start = addDays(end, -(KIS_RECENT_DAYS - 1))
    periods.push({ trId: 'CTSC9215R', start: start < KIS_HISTORY_START ? KIS_HISTORY_START : start, end })
  }
  return periods
}

async function fetchKisOrders(account: KisAccount, full: boolean, names: Map<string, string>) {
  const rows: OrderRow[] = []

  for (const period of kisPeriods(full)) {
    try {
      rows.push(...(await fetchKisPeriod(account, period, names)))
    } catch (error) {
      if (period.trId !== 'CTSC9215R') throw error
      const range = `${period.start.toISOString().slice(0, 10)}~${period.end.toISOString().slice(0, 10)}`
      const warning = `${account} ${range} 조회 실패: ${sanitizeError(error)}`
      console.warn(`[orders] ${warning}`)
      return { rows, warning }
    }
  }

  return { rows, warning: undefined }
}

async function fetchKisPeriod(
  account: KisAccount,
  { trId, start, end }: KisPeriod,
  names: Map<string, string>,
): Promise<OrderRow[]> {
  const { cano, acntPrdtCd } = getKisCredentials(account)
  const yyyymmdd = (day: Date) => day.toISOString().slice(0, 10).replaceAll('-', '')

  const rows: OrderRow[] = []
  let fk = ''
  let nk = ''
  let trCont = ''

  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw new Error(`KIS 체결 내역이 ${MAX_PAGES}페이지를 넘음`)

    const headers: Record<string, string> = { tr_id: trId, custtype: 'P' }
    if (trCont) headers.tr_cont = trCont

    const response = await callBroker('KIS', () =>
      kisGet(account, '/uapi/domestic-stock/v1/trading/inquire-daily-ccld', headers, {
        CANO: cano,
        ACNT_PRDT_CD: acntPrdtCd,
        INQR_STRT_DT: yyyymmdd(start),
        INQR_END_DT: yyyymmdd(end),
        SLL_BUY_DVSN_CD: '00',
        PDNO: '',
        CCLD_DVSN: '01',
        INQR_DVSN: '00',
        INQR_DVSN_3: '00',
        ORD_GNO_BRNO: '',
        ODNO: '',
        INQR_DVSN_1: '',
        EXCG_ID_DVSN_CD: 'KRX',
        CTX_AREA_FK100: fk,
        CTX_AREA_NK100: nk,
      }),
    )
    const { data } = response
    if (data.rt_cd !== '0') throw new Error(`KIS 체결조회 실패: ${data.msg1}`)
    if (!Array.isArray(data.output1)) throw new Error('KIS 응답의 체결 목록이 배열이 아님')

    for (const item of data.output1) {
      if (item.pdno && item.prdt_name) names.set(normalizeTicker(item.pdno), item.prdt_name)

      const filledQuantity = numberOrNull(item.tot_ccld_qty)
      if (filledQuantity === null || filledQuantity <= 0) continue
      if (item.sll_buy_dvsn_cd !== '01' && item.sll_buy_dvsn_cd !== '02') {
        throw new Error(`KIS 주문의 알 수 없는 매매구분: ${item.sll_buy_dvsn_cd}`)
      }

      const orderedAt = new Date(
        `${item.ord_dt.slice(0, 4)}-${item.ord_dt.slice(4, 6)}-${item.ord_dt.slice(6, 8)}` +
          `T${item.ord_tmd.slice(0, 2)}:${item.ord_tmd.slice(2, 4)}:${item.ord_tmd.slice(4, 6)}+09:00`,
      )

      rows.push({
        profileId: PROFILE_ID,
        source: 'KIS',
        accountType: account,
        brokerOrderId: `${item.ord_dt}-${item.ord_gno_brno}-${item.odno}`,
        ticker: item.pdno,
        side: item.sll_buy_dvsn_cd === '01' ? 'SELL' : 'BUY',
        orderType: item.ord_dvsn_cd === '01' ? 'MARKET' : 'LIMIT',
        quantity: numberOrNull(item.ord_qty) ?? filledQuantity,
        currency: 'KRW',
        status: 'FILLED',
        filledQuantity,
        avgFilledPrice: numberOrNull(item.avg_prvs),
        orderedAt,
        filledAt: orderedAt,
      })
    }

    if (response.trCont !== 'M' && response.trCont !== 'F') break
    fk = data.ctx_area_fk100
    nk = data.ctx_area_nk100
    trCont = 'N'
  }

  return rows
}
