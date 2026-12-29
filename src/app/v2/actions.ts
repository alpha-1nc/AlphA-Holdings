'use server'

import { revalidatePath } from 'next/cache'

import type { Currency } from '@/generated/prisma'
import { prisma } from '@/lib/prisma'
import { callBroker } from '@/lib/broker/rate-limit'
import { sanitizeError } from '@/lib/broker/sync-engine'
import { tossGet } from '@/lib/broker/toss-client'
import { getAdminData, type AdminData } from '@/lib/league/admin'
import { addAiPlayer, PlayerError, removeAiPlayer, renameAiPlayer, restoreAiPlayer } from '@/lib/league/ai-players'
import { isAiKind } from '@/lib/league/players'
import { savePicks, type Pick, type PickPlayer } from '@/lib/league/save-picks'
import { isDayFinished, marketDay, normalizeTicker, type Market } from '@/lib/market/market-date'
import { clearViewCache } from '@/lib/view-cache'

type Result = { ok: true } | { ok: false; error: string }

const UNDO_LIMIT_MS = 10 * 60 * 1000

/** AI 선수나 후보가 바뀐 뒤 */
function revalidateViews(managePath: string) {
  clearViewCache()
  revalidatePath('/v2/today')
  revalidatePath('/v2/league')
  revalidatePath(managePath)
}

function revalidateCandidates() {
  clearViewCache()
  revalidatePath('/v2/today')
  revalidatePath('/v2/league')
  revalidatePath('/v2/manage/candidates')
  revalidatePath('/watchlist')
}

export async function loadAdmin(): Promise<{ ok: true; data: AdminData } | { ok: false; error: string }> {
  try {
    return { ok: true, data: await getAdminData() }
  } catch (error) {
    console.error('[v2] 관리 메뉴를 불러오지 못함:', sanitizeError(error))
    return { ok: false, error: sanitizeError(error) }
  }
}

export async function submitPicks(
  player: PickPlayer,
  text: string,
  dryRun: boolean,
): Promise<{ ok: boolean; keep: boolean; effectiveFrom: string; picks: Pick[]; errors: string[]; warnings: string[] }> {
  const failed = (message: string) => ({ ok: false, keep: false, effectiveFrom: '', picks: [], errors: [message], warnings: [] })
  if (typeof player !== 'string' || !isAiKind(player) || typeof text !== 'string' || typeof dryRun !== 'boolean') {
    return failed('입력이 올바르지 않습니다.')
  }
  try {
    const result = await savePicks({ player, text, dryRun })
    if (result.ok && !dryRun) {
      revalidateViews('/v2/manage/picks')
    }
    return result
  } catch (error) {
    console.error('[v2] 종목 등록 실패:', sanitizeError(error))
    return failed(sanitizeError(error))
  }
}

async function changePlayer(run: () => Promise<void>, ...args: unknown[]): Promise<Result> {
  if (args.some(a => typeof a !== 'string')) return { ok: false, error: '입력이 올바르지 않습니다.' }
  try {
    await run()
  } catch (error) {
    if (error instanceof PlayerError) return { ok: false, error: error.message }
    console.error('[v2] AI 선수 변경 실패:', sanitizeError(error))
    return { ok: false, error: `저장하지 못했습니다: ${sanitizeError(error)}` }
  }
  revalidateViews('/v2/manage/picks')
  return { ok: true }
}

export async function addPlayer(name: string) {
  return changePlayer(() => addAiPlayer(name), name)
}

export async function renamePlayer(kind: string, name: string) {
  return changePlayer(() => renameAiPlayer(kind, name), kind, name)
}

export async function removePlayer(kind: string) {
  return changePlayer(() => removeAiPlayer(kind), kind)
}

export async function restorePlayer(kind: string) {
  return changePlayer(() => restoreAiPlayer(kind), kind)
}

async function findProfileLabel() {
  const profile = await prisma.profile.findUnique({
    where: { id: process.env.SYNC_PROFILE_ID! },
    select: { label: true },
  })
  if (!profile) throw new Error('SYNC_PROFILE_ID에 해당하는 Profile이 없음')
  return profile.label
}

/** 가장 최근에 장이 끝난 날의 종가와 통화 */
async function findLastClose(ticker: string, market: Market) {
  const data = await callBroker('TOSS', () =>
    tossGet('/api/v1/candles', { interval: '1d', count: '10', symbol: ticker }),
  )
  const candles: { timestamp: string; closePrice: string; currency: string }[] = data.result?.candles ?? []
  return candles
    .map(c => ({ day: marketDay(new Date(c.timestamp), market), close: Number.parseFloat(c.closePrice), currency: c.currency }))
    .filter(c => c.close > 0 && isDayFinished(c.day, market))
    .sort((a, b) => b.day.getTime() - a.day.getTime())[0]
}

export async function addCandidate(input: { symbol: string; name: string; region: string }): Promise<Result> {
  const market = input.region === 'US' || input.region === 'KR' ? input.region : null
  if (!market) return { ok: false, error: '미국과 한국 종목만 추가할 수 있습니다.' }
  const ticker = normalizeTicker(String(input.symbol).trim().toUpperCase())
  const companyName = String(input.name).trim().slice(0, 100) || ticker
  if (!/^[A-Z0-9.\-]{1,10}$/.test(ticker)) return { ok: false, error: `티커 형식이 아닙니다 (${ticker})` }

  try {
    const profileId = await findProfileLabel()
    const where = { profileId_ticker: { profileId, ticker } }
    const existing = await prisma.watchlistItem.findUnique({ where, select: { removedAt: true } })
    if (existing && !existing.removedAt) return { ok: false, error: '이미 목록에 있습니다.' }

    const last = await findLastClose(ticker, market)
    if (!last) return { ok: false, error: `시세가 없어 저장하지 않았습니다 (${ticker})` }
    if (last.currency !== (market === 'US' ? 'USD' : 'KRW')) {
      return { ok: false, error: `시세 통화(${last.currency})가 달라 저장하지 않았습니다 (${ticker})` }
    }

    const price = { addedPrice: last.close, addedCurrency: last.currency as Currency }
    await prisma.watchlistItem.upsert({
      where,
      create: { profileId, ticker, companyName, ...price },
      update: { companyName, ...price, removedAt: null, addedAt: new Date() },
    })
  } catch (error) {
    console.error('[v2] 후보 추가 실패:', sanitizeError(error))
    return { ok: false, error: `저장하지 못했습니다: ${sanitizeError(error)}` }
  }
  revalidateCandidates()
  return { ok: true }
}

export async function removeCandidate(id: string): Promise<Result> {
  try {
    const profileId = await findProfileLabel()
    await prisma.watchlistItem.updateMany({
      where: { id: String(id), profileId, removedAt: null },
      data: { removedAt: new Date() },
    })
  } catch (error) {
    console.error('[v2] 후보 삭제 실패:', sanitizeError(error))
    return { ok: false, error: `삭제하지 못했습니다: ${sanitizeError(error)}` }
  }
  revalidateCandidates()
  return { ok: true }
}

/** 삭제를 되돌린다. 더한 날과 그때 가격은 그대로 두고, 10분이 지나면 되돌리지 않는다. */
export async function restoreCandidate(id: string): Promise<Result> {
  try {
    const profileId = await findProfileLabel()
    const { count } = await prisma.watchlistItem.updateMany({
      where: { id: String(id), profileId, removedAt: { gte: new Date(Date.now() - UNDO_LIMIT_MS) } },
      data: { removedAt: null },
    })
    if (count === 0) return { ok: false, error: '삭제한 지 10분이 지나 되돌릴 수 없습니다.' }
  } catch (error) {
    console.error('[v2] 후보 되돌리기 실패:', sanitizeError(error))
    return { ok: false, error: `되돌리지 못했습니다: ${sanitizeError(error)}` }
  }
  revalidateCandidates()
  return { ok: true }
}

/** 판단 이유 한 줄 */
export async function saveReason(id: string, text: string): Promise<Result> {
  if (typeof id !== 'string' || typeof text !== 'string') return { ok: false, error: '입력이 올바르지 않습니다.' }
  try {
    await prisma.decision.update({ where: { id }, data: { reason: text.slice(0, 200).trim() || null } })
    // 다시 들어왔을 때 새 이유가 보이게 한다. 입력 칸은 자기 상태를 유지한다.
    revalidatePath('/v2/judge/[ticker]', 'page')
    return { ok: true }
  } catch (error) {
    console.error('[v2] 이유 저장 실패:', sanitizeError(error))
    return { ok: false, error: sanitizeError(error) }
  }
}
