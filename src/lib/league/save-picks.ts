import { prisma } from '@/lib/prisma'
import { kstDateKey, kstDayStart } from '@/lib/kst-date'
import { callBroker } from '@/lib/broker/rate-limit'
import { sanitizeError } from '@/lib/broker/sync-engine'
import { tossGet } from '@/lib/broker/toss-client'
import type { Market } from '@/lib/market/market-date'
import { ensureSeason, SEASON } from './season'

const DAY_MS = 24 * 60 * 60 * 1000
const TICKER_PATTERN: Record<Market, RegExp> = {
  KR: /^\d[0-9A-Z]{5}$/,
  US: /^[A-Z][A-Z0-9.\-]{0,9}$/,
}
const CURRENCY: Record<Market, string> = { US: 'USD', KR: 'KRW' }

export type PickPlayer = 'CLAUDE' | 'CHATGPT'

export interface Pick {
  ticker: string
  market: Market
  name: string
  /** 0~1 */
  weight: number
}

interface ParsedLine {
  line: number
  ticker: string
  market: Market
  name: string
  percent: number
}

function parsePicks(text: string) {
  const rows: ParsedLine[] = []
  const errors: string[] = []
  const tickers = new Set<string>()
  let dataLines = 0
  let weightsValid = true
  let total = 0

  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('```') || !trimmed.includes('|')) return
    if (/^[\s|:-]*---[\s|:-]*$/.test(trimmed)) return

    const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
    if (cells[0] === '티커' && cells[1]?.startsWith('시장')) return

    dataLines++
    if (cells.length !== 4) {
      errors.push(`${line}행: 4칸이 아님 (티커 | 시장 | 종목명 | 비중)`)
      weightsValid = false
      return
    }

    const [ticker, market, name, weight] = cells
    const percent = /^\d+\s*%?$/.test(weight) ? Number.parseInt(weight, 10) : 0
    if (percent < 1) {
      errors.push(`${line}행: 비중은 1 이상의 정수여야 함 (${weight})`)
      weightsValid = false
    }
    total += percent
    if (tickers.has(ticker)) errors.push(`${line}행: 중복 티커 (${ticker})`)
    tickers.add(ticker)

    if (market !== 'US' && market !== 'KR') {
      errors.push(`${line}행: 시장은 US 또는 KR (${market})`)
    } else if (!TICKER_PATTERN[market].test(ticker)) {
      errors.push(`${line}행: ${market} 티커 형식이 아님 (${ticker})`)
    } else {
      rows.push({ line, ticker, market, name, percent })
    }
  })

  if (dataLines === 0) {
    errors.push('종목이 없음')
  } else if (weightsValid && total !== 100) {
    errors.push(`비중 합계가 100이 아님 (${total})`)
  }

  return { rows, errors }
}

async function checkQuote({ line, ticker, market }: ParsedLine): Promise<string | null> {
  try {
    const data = await callBroker('TOSS', () =>
      tossGet('/api/v1/candles', { interval: '1d', count: '200', symbol: ticker }),
    )
    const candles: { currency?: string }[] = data.result?.candles
    if (!Array.isArray(candles) || candles.length === 0) return `${line}행: 시세가 없음 (${ticker})`
    if (candles[0].currency !== CURRENCY[market]) {
      return `${line}행: 시세 통화(${candles[0].currency})가 ${market} 시장과 다름 (${ticker})`
    }
    return null
  } catch (error) {
    return `${line}행: 시세 조회 실패 (${ticker}): ${sanitizeError(error)}`
  }
}

const quarterStart = (date: Date) =>
  new Date(Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 3) * 3, 1))

/** 적용일과, 분기 제한에 걸리는지, 교체할 적용 전 묶음을 정한다. */
async function planSave(player: PickPlayer) {
  const today = kstDayStart()
  const season = await prisma.season.findUnique({
    where: { name: SEASON.name },
    include: { players: true },
  })
  const playerId = season?.players.find(p => p.kind === player)?.id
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

  const errors: string[] = []
  const pending: Date[] = []
  if (effectiveFrom > SEASON.endDate) errors.push('시즌이 끝나 적용할 수 없음')

  if (!preSeason && playerId) {
    const from = quarterStart(effectiveFrom)
    const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 3, 1))
    const batches = await prisma.playerPosition.findMany({
      where: { playerId, effectiveFrom: { gte: from, lt: to } },
      select: { effectiveFrom: true },
      distinct: ['effectiveFrom'],
    })
    for (const batch of batches) {
      const applied = await prisma.playerDaily.findFirst({
        where: { playerId, date: { gte: batch.effectiveFrom } },
        select: { id: true },
      })
      if (applied) {
        errors.push('이번 분기에 이미 적용된 구성이 있음 (분기마다 한 번만 변경 가능)')
        break
      }
      pending.push(batch.effectiveFrom)
    }
  }

  return { effectiveFrom, pending, errors }
}

export async function savePicks({ player, text, dryRun }: { player: PickPlayer; text: string; dryRun: boolean }) {
  const { rows, errors } = parsePicks(text)
  for (const row of rows) {
    const error = await checkQuote(row)
    if (error) errors.push(error)
  }

  const plan = await planSave(player)
  errors.push(...plan.errors)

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
    await prisma.$transaction([
      // 같은 적용일 묶음과, 이번 분기의 아직 적용 전인 묶음을 교체한다.
      prisma.playerPosition.deleteMany({
        where: { playerId, effectiveFrom: { in: [plan.effectiveFrom, ...plan.pending] } },
      }),
      prisma.playerPosition.createMany({
        data: picks.map(p => ({ ...p, playerId, effectiveFrom: plan.effectiveFrom })),
      }),
    ])
  }

  return { ok: errors.length === 0, effectiveFrom, picks, errors }
}
