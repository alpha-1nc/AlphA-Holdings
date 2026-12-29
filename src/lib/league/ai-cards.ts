import { prisma } from '@/lib/prisma'
import { kstDateKey, kstDayStart } from '@/lib/kst-date'
import { normalizeTicker, type Market } from '@/lib/market/market-date'
import { percent } from '@/app/v2/format'
import { loadQuotes, multiplier } from './compute'
import { AI_WHERE, quarterOf, type PlayerKind } from './players'
import { buildQuestion, buildReviewQuestion } from './question'
import { playersNeedingReview } from './review'
import { pickWindow, type PickWindow } from './save-picks'
import { ensureSeason, SEASON } from './season'
import { standings, toSeries } from './view'

export interface AiCard {
  kind: PlayerKind
  name: string
  current: { ticker: string; name: string; weight: number }[] | null
  window: PickWindow
  needsReview: boolean
  /** 이번 분기에 유지로 점검한 날 "YYYY-MM-DD" */
  keptOn: string | null
  /** 지금 바꿀 수 없으면 빈 문자열 */
  question: string
}

interface Position {
  ticker: string
  name: string | null
  market: string
  weight: number
  effectiveFrom: Date
}

interface Player {
  id: string
  positions: Position[]
  days: { date: Date; contributions: unknown }[]
  answers: { kind: string; text: string; createdAt: Date }[]
}

const dayKey = (date: Date) => date.toISOString().slice(0, 10)

/** 끊기지 않고 들고 있던 첫 묶음의 적용일부터 마지막 기록 날짜까지의 원화 수익률(%) */
async function heldReturns(player: Player, current: Position[]): Promise<Map<string, number>> {
  const last = player.days.at(-1)?.date
  const returns = new Map<string, number>()
  if (!last) return returns

  const batches = new Map<number, Set<string>>()
  for (const p of player.positions) {
    const time = p.effectiveFrom.getTime()
    if (!batches.has(time)) batches.set(time, new Set())
    batches.get(time)!.add(normalizeTicker(p.ticker))
  }
  const newestFirst = [...batches].sort(([a], [b]) => b - a)

  const snapshots = await prisma.portfolioSnapshot.findMany({
    where: { profileId: process.env.SYNC_PROFILE_ID!, snapshotKind: 'DAILY', date: { lte: last } },
    select: { date: true, usdRate: true, positions: true },
    orderBy: { date: 'asc' },
  })
  const tickers = current.map(p => normalizeTicker(p.ticker))
  const quotes = await loadQuotes(tickers, last, snapshots)

  for (const position of current) {
    const ticker = normalizeTicker(position.ticker)
    let since = position.effectiveFrom.getTime()
    for (const [time, held] of newestFirst) {
      if (!held.has(ticker)) break
      since = time
    }
    // compute()가 비중을 맞춘 날
    const from = player.days.find(d => d.date.getTime() >= since)?.date
    if (!from) continue
    const holding = { ticker, market: position.market as Market, weight: position.weight, name: position.name }
    try {
      returns.set(ticker, (multiplier(quotes, holding, from, last) - 1) * 100)
    } catch {
      // 가격이나 환율이 없으면 "-"
    }
  }
  return returns
}

async function reviewQuestion(player: Player, current: Position[], ranking: string[], start: string) {
  const latest = player.days.at(-1)
  const applied = latest && latest.date >= current[0].effectiveFrom ? latest : null
  const weights = new Map(
    ((applied?.contributions ?? []) as { ticker: string; weight: number }[]).map(c => [c.ticker, c.weight]),
  )
  const returns = await heldReturns(player, current)

  const holdings = current
    .map(p => {
      const ticker = normalizeTicker(p.ticker)
      return { ...p, ticker, weight: applied ? (weights.get(ticker) ?? p.weight) : p.weight }
    })
    .sort((a, b) => b.weight - a.weight)
    .map(p => {
      const change = returns.get(p.ticker)
      return [
        p.ticker,
        p.market,
        p.name ?? p.ticker,
        `${(p.weight * 100).toFixed(1)}%`,
        change === undefined ? '-' : percent(change),
      ].join(' | ')
    })

  // answers는 최신순
  const pick = player.answers.find(a => a.kind === 'PICK')
  const keep = pick && player.answers.find(a => a.kind === 'KEEP' && a.createdAt > pick.createdAt)
  const reasons = !pick
    ? null
    : keep
      ? `${pick.text.trim()}\n\n(${kstDateKey(keep.createdAt)} 점검)\n${keep.text.trim()}`
      : pick.text.trim()

  return buildReviewQuestion({
    date: dayKey(latest?.date ?? current[0].effectiveFrom),
    holdings,
    ranking,
    reasons,
    start,
  })
}

/** AI 선수 종목 화면에 쓰는 값 */
export async function loadAiCards(): Promise<AiCard[]> {
  const where = { name: SEASON.name }
  if (!(await prisma.season.findUnique({ where, select: { id: true } }))) await ensureSeason()

  const season = await prisma.season.findUniqueOrThrow({
    where,
    include: { players: { where: { removedAt: null }, include: { days: { orderBy: { date: 'asc' } } } } },
  })
  const [players, needing] = await Promise.all([
    prisma.leaguePlayer.findMany({
      where: { seasonId: season.id, ...AI_WHERE },
      include: {
        positions: true,
        days: { select: { date: true, contributions: true }, orderBy: { date: 'asc' } },
        answers: { orderBy: { createdAt: 'desc' } },
      },
      orderBy: { createdAt: 'asc' },
    }),
    playersNeedingReview(),
  ])

  const ranking = standings(season.players.map(toSeries)).players.map(
    p => `${p.rank}. ${p.name} ${percent(p.series.findLast(v => v !== null)! - 100)}`,
  )
  const quarter = quarterOf(kstDayStart()).from

  return Promise.all(
    players.map(async player => {
      const kind = player.kind as PlayerKind
      const latest = Math.max(...player.positions.map(p => p.effectiveFrom.getTime()))
      const current = player.positions
        .filter(p => p.effectiveFrom.getTime() === latest)
        .sort((a, b) => b.weight - a.weight)
      const window = await pickWindow(kind)
      const kept = player.answers.find(a => a.kind === 'KEEP' && a.effectiveFrom >= quarter)

      let question = ''
      if (window.state === 'open') {
        question =
          window.preSeason || current.length === 0
            ? buildQuestion(window)
            : await reviewQuestion(player, current, ranking, window.start)
      }

      return {
        kind,
        name: player.displayName,
        current:
          current.length === 0
            ? null
            : current.map(p => ({ ticker: p.ticker, name: p.name ?? p.ticker, weight: p.weight })),
        window,
        needsReview: needing.some(n => n.kind === kind),
        keptOn: kept ? kstDateKey(kept.createdAt) : null,
        question,
      }
    }),
  )
}
