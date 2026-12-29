import { prisma } from '@/lib/prisma'
import { kstDateKey, kstDayStart } from '@/lib/kst-date'
import { callBroker } from '@/lib/broker/rate-limit'
import { sanitizeError } from '@/lib/broker/sync-engine'
import { tossGet } from '@/lib/broker/toss-client'
import type { Market } from '@/lib/market/market-date'
import { searchYahooQuotes, type YahooQuote } from '@/lib/market/yahoo-search'
import { DEFAULT_AI, isAiKind, quarterOf, type PlayerKind } from './players'
import { ensureSeason, SEASON } from './season'

const DAY_MS = 24 * 60 * 60 * 1000
const TICKER_PATTERN: Record<Market, RegExp> = {
  KR: /^\d[0-9A-Z]{5}$/,
  US: /^[A-Z][A-Z0-9.\-]{0,9}$/,
}
const CURRENCY: Record<Market, string> = { US: 'USD', KR: 'KRW' }

/** AI 선수의 kind */
export type PickPlayer = PlayerKind

const MAX_ANSWER_LENGTH = 20_000

export interface Pick {
  ticker: string
  market: Market
  name: string
  /** 0~1 */
  weight: number
}

interface ParsedLine {
  line: number
  /** 붙여 넣은 그대로의 줄. 오류에 함께 보여 준다. */
  source: string
  ticker: string
  market: Market
  name: string
  percent: number
}

interface SourceLine {
  line: number
  text: string
}

const lineError = ({ line, source }: { line: number; source: string }, message: string) =>
  `${line}행: ${message} → ${source}`

/**
 * 답변 전체에서 종목 표가 있는 줄만 고른다.
 * 1) |가 든 첫 코드 블록 2) "티커 | 시장" 제목부터 |가 없는 줄 전까지 3) 전체
 */
function tableLines(text: string): SourceLine[] {
  const lines = text.replaceAll('｜', '|').split(/\r?\n/).map((t, i) => ({ line: i + 1, text: t.trim() }))

  let block: SourceLine[] | null = null
  for (const current of lines) {
    if (current.text.startsWith('```')) {
      if (block?.some(l => l.text.includes('|'))) return block
      block = block ? null : []
    } else {
      block?.push(current)
    }
  }
  // 닫히지 않은 코드 블록
  if (block?.some(l => l.text.includes('|'))) return block

  const header = lines.findIndex(l => /^\|?\s*티커\s*\|\s*시장/.test(l.text))
  if (header === -1) return lines
  const rest = lines.slice(header)
  const end = rest.findIndex(l => l.text && !l.text.includes('|'))
  return end === -1 ? rest : rest.slice(0, end)
}

/** 첫 코드 블록 내용이나 답변 전체가 "유지" 한 단어인지 */
function isKeep(text: string) {
  const block = text.match(/```[^\n]*\n([\s\S]*?)(```|$)/)?.[1]
  return text.trim() === '유지' || block?.trim() === '유지'
}

function parsePicks(text: string) {
  const rows: ParsedLine[] = []
  const errors: string[] = []
  const tickers = new Set<string>()
  let dataLines = 0
  let weightsValid = true
  let total = 0

  for (const { line, text: source } of tableLines(text)) {
    if (!source || source.startsWith('```') || !source.includes('|')) continue
    if (/^[\s|:-]*---[\s|:-]*$/.test(source)) continue

    const cells = source.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
    if (cells[0] === '티커' && cells[1]?.startsWith('시장')) continue

    const fail = (message: string) => errors.push(lineError({ line, source }, message))
    dataLines++
    if (cells.length !== 4) {
      fail('4칸이 아님 (티커 | 시장 | 종목명 | 비중)')
      weightsValid = false
      continue
    }

    const [ticker, market, name, weight] = cells
    const percent = /^\d+\s*%?$/.test(weight) ? Number.parseInt(weight, 10) : 0
    if (percent < 1) {
      fail(`비중은 1 이상의 정수여야 함 (${weight})`)
      weightsValid = false
    }
    total += percent
    if (tickers.has(ticker)) fail(`중복 티커 (${ticker})`)
    tickers.add(ticker)

    if (market !== 'US' && market !== 'KR') {
      fail(`시장은 US 또는 KR (${market})`)
    } else if (!TICKER_PATTERN[market].test(ticker)) {
      fail(`${market} 티커 형식이 아님 (${ticker})`)
    } else {
      rows.push({ line, source, ticker, market, name, percent })
    }
  }

  if (dataLines === 0) {
    errors.push('종목이 없음')
  } else if (weightsValid && total !== 100) {
    errors.push(`비중 합계가 100이 아님 (${total})`)
  }

  return { rows, errors }
}

async function checkQuote(row: ParsedLine): Promise<string | null> {
  const { ticker, market } = row
  try {
    const data = await callBroker('TOSS', () =>
      tossGet('/api/v1/candles', { interval: '1d', count: '200', symbol: ticker }),
    )
    const candles: { currency?: string }[] = data.result?.candles
    if (!Array.isArray(candles) || candles.length === 0) return lineError(row, `시세가 없음 (${ticker})`)
    if (candles[0].currency !== CURRENCY[market]) {
      return lineError(row, `시세 통화(${candles[0].currency})가 ${market} 시장과 다름 (${ticker})`)
    }
    return null
  } catch (error) {
    return lineError(row, `시세 조회 실패 (${ticker}): ${sanitizeError(error)}`)
  }
}

const FUND_TYPES = new Set(['ETF', 'MUTUALFUND'])
const FUND_NAME = /\b(ETF|ETN)\b/i

/** 티커와 시장이 모두 같은 야후 검색 결과 */
function sameListing(quote: YahooQuote, { ticker, market }: ParsedLine) {
  const symbol = quote.symbol?.toUpperCase() ?? ''
  if (market === 'KR') return /\.(KS|KQ)$/.test(symbol) && symbol.slice(0, -3) === ticker
  // 야후의 미국 티커에는 점이 없다. 점이 있으면 다른 나라 시장이다.
  return !symbol.includes('.') && symbol === ticker.replaceAll('.', '-')
}

/** ETF·ETN·펀드인지. 조회에 실패했거나 결과가 없으면 'unknown' */
async function checkFund(row: ParsedLine): Promise<'fund' | 'stock' | 'unknown'> {
  if (FUND_NAME.test(row.name)) return 'fund'
  try {
    const query = row.market === 'US' ? row.ticker.replaceAll('.', '-') : row.ticker
    const matches = (await searchYahooQuotes(query)).filter(q => sameListing(q, row))
    if (matches.length === 0) return 'unknown'
    const fund = matches.some(
      q => FUND_TYPES.has(q.quoteType?.toUpperCase() ?? '') || FUND_NAME.test(`${q.shortname ?? ''} ${q.longname ?? ''}`),
    )
    return fund ? 'fund' : 'stock'
  } catch (error) {
    console.warn(`[league] ETF 확인 실패 (${row.ticker}):`, sanitizeError(error))
    return 'unknown'
  }
}

/** 적용일과, 분기 제한에 걸리는지, 교체할 적용 전 묶음을 정한다. */
async function planSave(player: PickPlayer) {
  const today = kstDayStart()
  const season = await prisma.season.findUnique({
    where: { name: SEASON.name },
    include: { players: true },
  })
  const found = season?.players.find(p => p.kind === player)
  const playerId = found?.id
  // 시즌을 만들기 전에는 기본 AI 선수만 있다.
  const exists = isAiKind(player) && (found ? !found.removedAt : Object.hasOwn(DEFAULT_AI, player))
  const bossId = season?.players.find(p => p.kind === 'BOSS')?.id
  const bossStarted = bossId ? (await prisma.playerDaily.count({ where: { playerId: bossId } })) > 0 : false

  const preSeason = today <= SEASON.startDate && !bossStarted
  let effectiveFrom: Date = SEASON.startDate
  if (!preSeason) {
    const leagueDone = await prisma.syncLog.findFirst({
      where: { dateKey: kstDateKey(), source: 'LEAGUE', ok: true },
      select: { id: true },
    })
    effectiveFrom = leagueDone ? new Date(today.getTime() + DAY_MS) : today
  }

  /** 답변을 저장할 수 없는 이유 */
  const errors: string[] = []
  /** 종목을 바꿀 수 없는 이유. 유지 답변은 막지 않는다. */
  const changeErrors: string[] = []
  const pending: Date[] = []
  const ended = effectiveFrom > SEASON.endDate
  let applied = false
  if (!exists) errors.push('없는 선수입니다')
  if (ended) errors.push('시즌이 끝나 적용할 수 없음')

  if (!preSeason && playerId) {
    const { from, to } = quarterOf(effectiveFrom)
    const batches = await prisma.playerPosition.findMany({
      where: { playerId, effectiveFrom: { gte: from, lt: to } },
      select: { effectiveFrom: true },
      distinct: ['effectiveFrom'],
    })
    for (const batch of batches) {
      const used = await prisma.playerDaily.findFirst({
        where: { playerId, date: { gte: batch.effectiveFrom } },
        select: { id: true },
      })
      if (used) {
        applied = true
        changeErrors.push('이번 분기에 이미 적용된 구성이 있음 (분기마다 한 번만 변경 가능)')
        break
      }
      pending.push(batch.effectiveFrom)
    }
  }

  return { playerId, preSeason, effectiveFrom, ended, applied, pending, errors, changeErrors }
}

export type PickWindow =
  /** 지금 등록할 수 있다. start~end가 구성이 적용되는 기간, next는 다시 고를 수 있는 분기의 첫날 */
  | { state: 'open'; preSeason: boolean; start: string; end: string; next: string | null }
  /** 이번 분기에는 더 바꿀 수 없다. next가 null이면 이번 시즌에는 끝났다. */
  | { state: 'closed'; next: string | null }

const dateKey = (date: Date) => date.toISOString().slice(0, 10)

/** 등록할 수 있는 기간. savePicks와 같은 규칙(planSave)을 쓴다. */
export async function pickWindow(player: PickPlayer): Promise<PickWindow> {
  const { preSeason, effectiveFrom, ended, applied } = await planSave(player)
  if (ended) return { state: 'closed', next: null }

  const nextStart = quarterOf(effectiveFrom).to
  const next = nextStart > SEASON.endDate ? null : dateKey(nextStart)
  if (applied) return { state: 'closed', next }

  const lastDay = new Date(nextStart.getTime() - DAY_MS)
  return {
    state: 'open',
    preSeason,
    start: dateKey(effectiveFrom),
    end: dateKey(lastDay < SEASON.endDate ? lastDay : SEASON.endDate),
    next,
  }
}

export async function savePicks({ player, text, dryRun }: { player: PickPlayer; text: string; dryRun: boolean }) {
  if (text.length > MAX_ANSWER_LENGTH) {
    const message = `답변이 너무 깁니다 (최대 ${MAX_ANSWER_LENGTH.toLocaleString('ko-KR')}자)`
    return { ok: false, keep: false, effectiveFrom: '', picks: [] as Pick[], errors: [message], warnings: [] as string[] }
  }

  const keep = isKeep(text)
  const { rows, errors } = keep ? { rows: [], errors: [] as string[] } : parsePicks(text)
  const warnings: string[] = []
  for (const row of rows) {
    const error = await checkQuote(row)
    if (error) errors.push(error)

    const fund = await checkFund(row)
    if (fund === 'fund') errors.push(`ETF는 고를 수 없습니다 (${row.ticker})`)
    else if (fund === 'unknown') warnings.push(`ETF인지 확인하지 못했습니다 (${row.ticker})`)
  }

  const plan = await planSave(player)
  errors.push(...plan.errors)
  if (!keep) errors.push(...plan.changeErrors)
  else {
    const held = plan.playerId ? await prisma.playerPosition.count({ where: { playerId: plan.playerId } }) : 0
    if (plan.preSeason || held === 0) errors.push('처음에는 종목을 골라야 합니다')
  }

  const picks: Pick[] = rows.map(({ ticker, market, name, percent }) => ({
    ticker,
    market,
    name,
    weight: percent / 100,
  }))
  const effectiveFrom = plan.effectiveFrom.toISOString().slice(0, 10)

  if (errors.length === 0 && !dryRun) {
    const season = await ensureSeason()
    const playerId = season.players.find(p => p.kind === player)!.id
    const answer = { playerId, kind: keep ? 'KEEP' : 'PICK', effectiveFrom: plan.effectiveFrom, text }

    if (keep) {
      const { from, to } = quarterOf(plan.effectiveFrom)
      await prisma.$transaction([
        prisma.pickAnswer.deleteMany({ where: { playerId, kind: 'KEEP', effectiveFrom: { gte: from, lt: to } } }),
        prisma.pickAnswer.create({ data: answer }),
      ])
    } else {
      // 같은 적용일 묶음과, 이번 분기의 아직 적용 전인 묶음을 교체한다.
      const replaced = { in: [plan.effectiveFrom, ...plan.pending] }
      await prisma.$transaction([
        prisma.playerPosition.deleteMany({ where: { playerId, effectiveFrom: replaced } }),
        prisma.playerPosition.createMany({
          data: picks.map(p => ({ ...p, playerId, effectiveFrom: plan.effectiveFrom })),
        }),
        prisma.pickAnswer.deleteMany({ where: { playerId, kind: 'PICK', effectiveFrom: replaced } }),
        prisma.pickAnswer.create({ data: answer }),
      ])
    }
  }

  return { ok: errors.length === 0, keep, effectiveFrom, picks, errors, warnings }
}
