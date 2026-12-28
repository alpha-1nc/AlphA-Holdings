import { prisma } from '@/lib/prisma'
import { kstDayStart } from '@/lib/kst-date'
import { normalizeTicker } from '@/lib/market/market-date'
import { findSyncWatchlist } from '@/lib/watchlist'
import { compute } from './compute'
import { PLAYERS, SEASON, type PlayerKind } from './season'

const DAY_MS = 24 * 60 * 60 * 1000
const TOLERANCE = 0.000001
const MAX_CONTRIBUTIONS = 6
const ROSTER: PlayerKind[] = ['BOSS', 'CLAUDE', 'CHATGPT', 'SP500', 'CANDIDATES', 'BOSS_FROZEN']

export interface ViewPlayer {
  kind: PlayerKind
  name: string
  rank: number
  /** 올라가면 양수. 비교할 날짜가 없으면 null */
  change: number | null
  /** dates와 같은 순서의 지수. 그 날 성적이 없으면 null */
  series: (number | null)[]
  /** 마지막 날짜의 기여도(%p) */
  contributions: { label: string; value: number }[]
}

export interface Board {
  title: string
  dates: string[]
  players: ViewPlayer[]
}

export type LeagueView =
  | { state: 'before'; start: string; daysLeft: number; roster: { name: string; status: string }[] }
  | { state: 'base'; roster: { name: string; status: string }[] }
  | ({ state: 'running' | 'ended' } & Board)
  | { state: 'empty'; message: string }

interface PlayerSeries {
  kind: PlayerKind
  days: Map<string, number>
}

const dayKey = (date: Date) => date.toISOString().slice(0, 10)
const order = (kind: PlayerKind) => ROSTER.indexOf(kind)

/** BOSS와 똑같이 움직인 BOSS_FROZEN은 따로 보여 주지 않는다. */
function hideFrozen(players: PlayerSeries[]): PlayerSeries[] {
  const boss = players.find(p => p.kind === 'BOSS')
  const frozen = players.find(p => p.kind === 'BOSS_FROZEN')
  if (!boss || !frozen) return players

  const same =
    boss.days.size === frozen.days.size &&
    [...boss.days].every(([date, value]) => {
      const other = frozen.days.get(date)
      return other !== undefined && Math.abs(value - other) <= TOLERANCE
    })
  return same ? players.filter(p => p !== frozen) : players
}

/** 그 날짜의 순위. 지수가 같으면 같은 순위 */
function rankAt(players: PlayerSeries[], date: string) {
  const rows = players
    .filter(p => p.days.has(date))
    .map(p => ({ kind: p.kind, value: p.days.get(date)! }))
    .sort((a, b) => b.value - a.value || order(a.kind) - order(b.kind))

  const ranks = new Map<PlayerKind, number>()
  rows.forEach((row, i) => {
    const tied = i > 0 && Math.abs(rows[i - 1].value - row.value) <= TOLERANCE
    ranks.set(row.kind, tied ? ranks.get(rows[i - 1].kind)! : i + 1)
  })
  const allSame = rows.length > 1 && Math.abs(rows[0].value - rows[rows.length - 1].value) <= TOLERANCE
  return { kinds: rows.map(r => r.kind), ranks, allSame }
}

/** 마지막 날짜 순위대로 선수를 세운다. */
export function standings(all: PlayerSeries[]) {
  const players = hideFrozen(all.filter(p => p.days.size > 0))
  const dates = [...new Set(players.flatMap(p => [...p.days.keys()]))].sort()
  const last = dates.at(-1)
  if (!last) return { dates, players: [] }

  const now = rankAt(players, last)
  const weekAgo = dayKey(new Date(new Date(`${last}T00:00:00.000Z`).getTime() - 7 * DAY_MS))
  const compareDate = dates.findLast(d => d <= weekAgo)
  const before = compareDate ? rankAt(players, compareDate) : null

  return {
    dates,
    players: now.kinds.map(kind => {
      const rank = now.ranks.get(kind)!
      // 모두 같은 지수였던 날(기준일)은 순위가 없었던 것으로 본다.
      const previous = before && !before.allSame ? before.ranks.get(kind) : undefined
      const days = players.find(p => p.kind === kind)!.days
      return {
        kind,
        name: PLAYERS[kind],
        rank,
        change: previous === undefined ? null : previous - rank,
        series: dates.map(d => days.get(d) ?? null),
      }
    }),
  }
}

async function loadNames(): Promise<(ticker: string) => string> {
  const [positions, holdings, decisions, watchlist] = await Promise.all([
    prisma.playerPosition.findMany({ where: { name: { not: null } }, select: { ticker: true, name: true }, orderBy: { effectiveFrom: 'desc' } }),
    prisma.holding.findMany({ where: { name: { not: null } }, select: { ticker: true, name: true } }),
    prisma.decision.findMany({ where: { name: { not: null } }, select: { ticker: true, name: true }, orderBy: { date: 'desc' } }),
    prisma.watchlistItem.findMany({ select: { ticker: true, companyName: true } }),
  ])

  const names = new Map<string, string>()
  const add = (rawTicker: string, name: string | null) => {
    const ticker = normalizeTicker(rawTicker)
    if (name && !names.has(ticker)) names.set(ticker, name)
  }
  positions.forEach(p => add(p.ticker, p.name))
  holdings.forEach(h => add(h.ticker, h.name))
  decisions.forEach(d => add(d.ticker, d.name))
  watchlist.forEach(w => add(w.ticker, w.companyName))

  return ticker => (ticker === 'SPY' ? 'S&P500 ETF' : ticker === 'CASH' ? '현금' : (names.get(ticker) ?? ticker))
}

function topContributions(items: { ticker: string; value: number }[], nameOf: (ticker: string) => string) {
  const sorted = items
    .filter(c => c.ticker !== 'CASH' || Math.abs(c.value) > TOLERANCE)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
  const shown = sorted.slice(0, MAX_CONTRIBUTIONS).map(c => ({ label: nameOf(c.ticker), value: c.value }))
  const rest = sorted.slice(MAX_CONTRIBUTIONS)
  if (rest.length > 0) {
    shown.push({ label: `그 외 ${rest.length}종목`, value: rest.reduce((sum, c) => sum + c.value, 0) })
  }
  return shown
}

/** 선수별 준비 상태 */
async function loadRoster(seasonId: string | undefined) {
  const [positions, watchlist] = await Promise.all([
    seasonId
      ? prisma.playerPosition.findMany({
          where: { player: { seasonId, kind: { in: ['CLAUDE', 'CHATGPT'] } } },
          select: { ticker: true, effectiveFrom: true, player: { select: { kind: true } } },
          orderBy: { effectiveFrom: 'desc' },
        })
      : [],
    findSyncWatchlist(),
  ])

  const aiStatus = (kind: PlayerKind) => {
    const mine = positions.filter(p => p.player.kind === kind)
    const count = mine.filter(p => p.effectiveFrom.getTime() === mine[0].effectiveFrom.getTime() && p.ticker !== 'CASH').length
    return count > 0 ? `${count}종목 등록` : '종목 없음'
  }
  const candidates = watchlist.filter(w => w.ticker !== 'CASH' && w.addedCurrency !== 'JPY').length
  const status: Record<PlayerKind, string> = {
    BOSS: '세 계좌',
    CLAUDE: aiStatus('CLAUDE'),
    CHATGPT: aiStatus('CHATGPT'),
    SP500: 'SPY',
    CANDIDATES: candidates > 0 ? `${candidates}종목` : '후보 없음',
    BOSS_FROZEN: '시작일에 자동 고정',
  }
  return ROSTER.map(kind => ({ name: PLAYERS[kind], status: status[kind] }))
}

/** DB에 저장된 성적만 읽는다. */
export async function getLeagueView(): Promise<LeagueView> {
  const today = kstDayStart()
  const season = await prisma.season.findUnique({
    where: { name: SEASON.name },
    include: { players: { include: { days: { select: { date: true, indexValue: true } } } } },
  })
  const series: PlayerSeries[] = (season?.players ?? []).map(p => ({
    kind: p.kind as PlayerKind,
    days: new Map(p.days.map(d => [dayKey(d.date), d.indexValue])),
  }))
  const { dates, players } = standings(series)
  const ended = today > SEASON.endDate

  if (ended && dates.length < 2) return { state: 'empty', message: `${SEASON.name} 시즌 기록이 없습니다.` }
  if (dates.length === 0) {
    return {
      state: 'before',
      start: dayKey(SEASON.startDate),
      daysLeft: Math.round((SEASON.startDate.getTime() - today.getTime()) / DAY_MS),
      roster: await loadRoster(season?.id),
    }
  }
  if (dates.length === 1) return { state: 'base', roster: await loadRoster(season?.id) }

  const last = new Date(`${dates.at(-1)}T00:00:00.000Z`)
  const [rows, nameOf] = await Promise.all([
    prisma.playerDaily.findMany({
      where: { date: last, player: { seasonId: season!.id } },
      select: { contributions: true, player: { select: { kind: true } } },
    }),
    loadNames(),
  ])
  const contributions = new Map(
    rows.map(r => [r.player.kind, (r.contributions ?? []) as unknown as { ticker: string; value: number }[]]),
  )

  return {
    state: ended ? 'ended' : 'running',
    title: ended ? `${SEASON.name} 시즌 최종` : `${SEASON.name} 시즌`,
    dates,
    players: players.map(p => ({ ...p, contributions: topContributions(contributions.get(p.kind) ?? [], nameOf) })),
  }
}

/** start부터 오늘까지 계산해 보여 주기만 한다. 저장하지 않는다. */
export async function getLeaguePreview(start: string): Promise<LeagueView> {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(start) ? new Date(`${start}T00:00:00.000Z`) : null
  if (!from || Number.isNaN(from.getTime()) || dayKey(from) !== start) {
    return { state: 'empty', message: '날짜를 2026-12-01처럼 써 주세요.' }
  }

  const result = await compute({ start: from, end: kstDayStart() })
  const { dates, players } = standings(
    result.players.map(p => ({ kind: p.kind, days: new Map(p.days.map(d => [dayKey(d.date), d.indexValue])) })),
  )
  if (dates.length < 2) return { state: 'empty', message: '기록이 이틀 이상 있는 날짜를 골라 주세요.' }

  const nameOf = await loadNames()
  return {
    state: 'running',
    title: '미리보기',
    dates,
    players: players.map(p => ({
      ...p,
      contributions: topContributions(result.players.find(r => r.kind === p.kind)!.days.at(-1)!.contributions, nameOf),
    })),
  }
}
