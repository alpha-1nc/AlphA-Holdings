import { loadLabels } from '@/lib/league/view'
import { normalizeTicker } from '@/lib/market/market-date'
import { prisma } from '@/lib/prisma'

/** 스냅샷은 16:30 KST에 찍는다. 날짜 키(T00:00Z)에서 그 시각까지의 차이 */
const SNAPSHOT_OFFSET_MS = 7.5 * 60 * 60 * 1000
const CASH = 'CASH'

const ACCOUNTS = [
  { key: 'all', label: '전체', types: null },
  { key: 'direct', label: '직투', types: ['US_DIRECT', 'KR_DIRECT', 'JP_DIRECT'] },
  { key: 'isa', label: 'ISA', types: ['ISA'] },
  { key: 'pension', label: '연금', types: ['PENSION'] },
] as const

export type AccountKey = (typeof ACCOUNTS)[number]['key']

export interface TodayItem {
  /** 그날 없던 종목은 null */
  value: number | null
  change: number
}

export interface TodayDay {
  total: number
  /** 주가 + 환율. 비교할 날이 없으면 null */
  change: number | null
  ratio: number | null
  price: number
  fx: number
  bought: number
  sold: number
  methodChanged: boolean
  /** 새로 연결해 비교에서 뺀 계좌 이름 */
  connected: string[]
  items: Record<string, TodayItem>
}

export interface TodayAccount {
  key: AccountKey
  label: string
  /** 기록 중에 USD 종목이 한 번이라도 있었는지 */
  hasUsd: boolean
  dates: string[]
  days: TodayDay[]
  /** 마지막 기록의 종목. 그날 변화의 절댓값이 큰 순서 */
  order: { ticker: string; name: string }[]
}

interface RawPosition {
  ticker: string
  source?: string
  accountType: string
  currency: string
  quantity?: number | null
  marketValueKrw?: number | null
}

interface Position {
  ticker: string
  account: string
  currency: string
  /** 0이면 수량을 모른다 */
  q: number
  v: number
  sources: Set<string>
}

interface Snap {
  date: Date
  key: string
  rate: number | null
  /** `계좌|티커` */
  positions: Map<string, Position>
}

interface Move {
  account: string
  ticker: string
  v0: number
  v1: number
  price: number
  fx: number
  trade: number
  method: number
  /** 새로 연결한 계좌면 그 이름 */
  connected?: string
}

function readPositions(raw: unknown): Map<string, Position> {
  const positions = new Map<string, Position>()
  const unknownQuantity = new Set<string>()

  for (const p of Array.isArray(raw) ? (raw as RawPosition[]) : []) {
    const ticker = normalizeTicker(p.ticker)
    if (p.accountType === CASH || ticker === CASH) continue
    const q = Number(p.quantity ?? 0)
    const v = Number(p.marketValueKrw ?? 0)
    if (!(q > 0) && v === 0) continue

    const id = `${p.accountType}|${ticker}`
    const held = positions.get(id) ?? { ticker, account: p.accountType, currency: p.currency, q: 0, v: 0, sources: new Set<string>() }
    held.q += q
    held.v += v
    held.sources.add(p.source ?? '')
    positions.set(id, held)
    if (!(q > 0)) unknownQuantity.add(id)
  }

  for (const id of unknownQuantity) positions.get(id)!.q = 0
  return positions
}

/** 계좌의 기록 방식(source)이 바뀌었는지. 전량 매도와 첫 매수는 아니다. */
function methodChanged(before: Position[], after: Position[]): boolean {
  const s0 = new Set(before.flatMap(p => [...p.sources]))
  const s1 = new Set(after.flatMap(p => [...p.sources]))
  const removed = [...s0].some(s => !s1.has(s))
  const added = [...s1].some(s => !s0.has(s))
  if (removed && added) return true
  if (!removed && !added) return false

  // 한쪽만 바뀌었으면, 계속 가진 종목의 source가 달라졌을 때만
  return after.some(p => {
    const old = before.find(o => o.ticker === p.ticker)
    return old !== undefined && [...old.sources].sort().join() !== [...p.sources].sort().join()
  })
}

type Close = (ticker: string, currency: string, date: Date) => number | undefined
type Traded = (ticker: string, from: Date, to: Date) => boolean
type AccountTraded = (types: readonly string[], from: Date, to: Date) => boolean

/** 앞 기록에 전혀 없다가 체결 없이 나타난 계좌. accountType → 계좌 이름 */
function connectedAccounts(prev: Snap, cur: Snap, accountTraded: AccountTraded): Map<string, string> {
  const connected = new Map<string, string>()
  for (const { label, types } of ACCOUNTS) {
    if (types === null) continue
    const has = (snap: Snap) => [...snap.positions.values()].some(p => (types as readonly string[]).includes(p.account))
    if (has(prev) || !has(cur) || accountTraded(types, prev.date, cur.date)) continue
    for (const type of types) connected.set(type, label)
  }
  return connected
}

/** 바로 앞 기록과 비교한 종목별 변화 */
function compare(prev: Snap, cur: Snap, close: Close, traded: Traded, accountTraded: AccountTraded): Move[] {
  const connected = connectedAccounts(prev, cur, accountTraded)
  const list0 = [...prev.positions.values()]
  const list1 = [...cur.positions.values()]
  const changed = new Set(
    [...new Set([...list0, ...list1].map(p => p.account))].filter(account =>
      methodChanged(list0.filter(p => p.account === account), list1.filter(p => p.account === account)),
    ),
  )

  return [...new Set([...prev.positions.keys(), ...cur.positions.keys()])].map(id => {
    const a = prev.positions.get(id)
    const b = cur.positions.get(id)
    const { account, ticker, currency } = (b ?? a)!
    const v0 = a?.v ?? 0
    const v1 = b?.v ?? 0
    const move: Move = { account, ticker, v0, v1, price: 0, fx: 0, trade: 0, method: 0 }

    const label = connected.get(account)
    if (label) return { ...move, method: v1 - v0, connected: label }
    if (changed.has(account)) return { ...move, method: v1 - v0 }

    const r0 = currency === 'USD' ? prev.rate : 1
    const r1 = currency === 'USD' ? cur.rate : 1
    // JPY와 환율을 알 수 없는 USD는 원화 평가금 차이만 본다.
    const splittable = currency !== 'JPY' && r0 !== null && r1 !== null

    if (!a) return { ...move, trade: v1 }
    if (!b) {
      if (!splittable || !(a.q > 0)) return { ...move, trade: -v0 }
      const p0 = a.v / (a.q * r0)
      const p1 = close(ticker, currency, cur.date) ?? p0
      return { ...move, price: a.q * (p1 - p0) * r0, fx: a.q * p1 * (r1 - r0), trade: -a.q * p1 * r1 }
    }
    if (!splittable || !(a.q > 0) || !(b.q > 0)) return { ...move, price: v1 - v0 }

    let q0 = a.q
    let p0 = a.v / (a.q * r0)
    const p1 = b.v / (b.q * r1)
    const factor = b.q / a.q
    const worth = v0 > 0 ? v1 / v0 : 0
    if ((factor >= 1.5 || factor <= 0.67) && worth >= 0.8 && worth <= 1.25 && !traded(ticker, prev.date, cur.date)) {
      q0 *= factor
      p0 /= factor
    }
    return { ...move, price: q0 * (p1 - p0) * r0, fx: q0 * p1 * (r1 - r0), trade: (b.q - q0) * p1 * r1 }
  })
}

const sum = <T>(list: T[], value: (item: T) => number) => list.reduce((total, item) => total + value(item), 0)

/** moves가 null이면 첫 기록이다. */
function summarize(positions: Position[], moves: Move[] | null): TodayDay {
  const items: Record<string, TodayItem> = {}
  for (const p of positions) {
    const item = (items[p.ticker] ??= { value: 0, change: 0 })
    item.value = item.value! + p.v
  }

  const trades = new Map<string, number>()
  for (const m of moves ?? []) {
    const item = (items[m.ticker] ??= { value: null, change: 0 })
    item.change += m.price + m.fx
    trades.set(m.ticker, (trades.get(m.ticker) ?? 0) + m.trade)
  }

  const price = sum(moves ?? [], m => m.price)
  const fx = sum(moves ?? [], m => m.fx)
  const base = sum(moves ?? [], m => m.v0)
  const change = moves ? price + fx : null

  return {
    total: sum(positions, p => p.v),
    change,
    ratio: change !== null && base !== 0 ? change / base : null,
    price,
    fx,
    bought: sum([...trades.values()], t => Math.max(t, 0)),
    sold: -sum([...trades.values()], t => Math.min(t, 0)),
    methodChanged: (moves ?? []).some(m => m.method !== 0 && !m.connected),
    connected: [...new Set((moves ?? []).flatMap(m => (m.connected ? [m.connected] : [])))],
    items,
  }
}

/** 동기화 프로필의 DAILY 스냅샷만 읽는다. 기록이 없는 계좌는 빠진다. */
export async function getTodayView(): Promise<TodayAccount[]> {
  const profileId = process.env.SYNC_PROFILE_ID!
  const rows = await prisma.portfolioSnapshot.findMany({
    where: { profileId, snapshotKind: 'DAILY' },
    select: { date: true, usdRate: true, positions: true },
    orderBy: { date: 'asc' },
  })
  if (rows.length === 0) return []

  let rate: number | null = null
  const snaps: Snap[] = rows.map(row => {
    rate = row.usdRate ?? rate
    return { date: row.date, key: row.date.toISOString().slice(0, 10), rate, positions: readPositions(row.positions) }
  })

  const vanished = new Set(
    snaps.flatMap((s, i) => (i === 0 ? [] : [...snaps[i - 1].positions].filter(([id]) => !s.positions.has(id)).map(([, p]) => p.ticker))),
  )
  const [prices, fills, nameOf] = await Promise.all([
    prisma.dailyPrice.findMany({
      where: { ticker: { in: [...vanished] } },
      select: { ticker: true, date: true, close: true },
      orderBy: { date: 'asc' },
    }),
    prisma.transaction.findMany({
      where: { profileId, filledQuantity: { gt: 0 } },
      select: { ticker: true, accountType: true, filledAt: true, orderedAt: true },
    }),
    loadLabels(),
  ])

  // US는 그날 미만, KR은 그날 이하의 가장 최근 종가
  const close: Close = (ticker, currency, date) =>
    prices.findLast(p => p.ticker === ticker && (currency === 'USD' ? p.date < date : p.date <= date))?.close
  const between = (fill: { filledAt: Date | null; orderedAt: Date }, from: Date, to: Date) => {
    const at = (fill.filledAt ?? fill.orderedAt).getTime()
    return at > from.getTime() + SNAPSHOT_OFFSET_MS && at <= to.getTime() + SNAPSHOT_OFFSET_MS
  }
  const traded: Traded = (ticker, from, to) => fills.some(f => normalizeTicker(f.ticker) === ticker && between(f, from, to))
  const accountTraded: AccountTraded = (types, from, to) => fills.some(f => types.includes(f.accountType) && between(f, from, to))

  const moves = snaps.map((s, i) => (i === 0 ? null : compare(snaps[i - 1], s, close, traded, accountTraded)))

  moves.forEach((list, i) => {
    if (!list) return
    const gap = sum(list, m => m.v1 - m.v0) - sum(list, m => m.price + m.fx + m.trade + m.method)
    if (Math.abs(gap) > 1) console.error(`[today] 변화 합이 맞지 않음: ${snaps[i].key}, 차이 ${gap}`)
  })

  return ACCOUNTS.flatMap(({ key, label, types }) => {
    const includes = (account: string) => types === null || (types as readonly string[]).includes(account)
    const positions = snaps.map(s => [...s.positions.values()].filter(p => includes(p.account)))
    const start = positions.findIndex(list => list.length > 0)
    if (start < 0) return []

    const days = positions
      .slice(start)
      .map((list, i) => summarize(list, i === 0 ? null : moves[start + i]!.filter(m => includes(m.account))))
    const order = Object.entries(days.at(-1)!.items)
      .filter(([, item]) => item.value !== null)
      .sort(([, a], [, b]) => Math.abs(b.change) - Math.abs(a.change) || b.value! - a.value!)
      .map(([ticker]) => ({ ticker, name: nameOf(ticker) }))

    const hasUsd = positions.some(list => list.some(p => p.currency === 'USD'))

    return [{ key, label, hasUsd, dates: snaps.slice(start).map(s => s.key), days, order }]
  })
}
