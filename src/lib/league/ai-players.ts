import { randomUUID } from 'node:crypto'

import { prisma } from '@/lib/prisma'
import { kstDayStart } from '@/lib/kst-date'
import { AI_WHERE, isAiKind, PLAYERS } from './players'
import { ensureSeason, SEASON } from './season'

const UNDO_LIMIT_MS = 10 * 60 * 1000
const MAX_NAME_LENGTH = 20

/** 사용자에게 그대로 보여 줄 오류 */
export class PlayerError extends Error {}

const same = (a: string, b: string) => a.normalize().toLowerCase() === b.normalize().toLowerCase()

function cleanName(raw: string) {
  const name = raw.trim()
  const length = [...name].length
  if (length < 1 || length > MAX_NAME_LENGTH) throw new PlayerError(`이름은 1~${MAX_NAME_LENGTH}자여야 합니다`)
  return name
}

/** 고정 선수나 지금 있는 AI 선수(exceptId 제외)의 이름이면 막는다. */
async function assertFree(seasonId: string, name: string, exceptId?: string) {
  const current = await prisma.leaguePlayer.findMany({
    where: { seasonId, ...AI_WHERE },
    select: { id: true, displayName: true },
  })
  const taken = [...Object.values(PLAYERS), ...current.filter(p => p.id !== exceptId).map(p => p.displayName)]
  if (taken.some(t => same(t, name))) throw new PlayerError('이미 있는 이름입니다')
}

async function findPlayer(kind: string) {
  const player = isAiKind(kind)
    ? await prisma.leaguePlayer.findFirst({ where: { kind, season: { name: SEASON.name } } })
    : null
  if (!player) throw new PlayerError('없는 선수입니다')
  return player
}

/** 삭제한 선수와 같은 이름이면 그 선수를 되살린다. */
export async function addAiPlayer(raw: string) {
  const name = cleanName(raw)
  if (kstDayStart() > SEASON.endDate) throw new PlayerError('시즌이 끝나 추가할 수 없습니다')
  const season = await ensureSeason()
  await assertFree(season.id, name)

  const removed = season.players
    .filter(p => isAiKind(p.kind) && p.removedAt && same(p.displayName, name))
    .sort((a, b) => b.removedAt!.getTime() - a.removedAt!.getTime())[0]
  if (removed) {
    await prisma.leaguePlayer.update({ where: { id: removed.id }, data: { removedAt: null, displayName: name } })
  } else {
    await prisma.leaguePlayer.create({ data: { seasonId: season.id, kind: `AI_${randomUUID()}`, displayName: name } })
  }
}

export async function renameAiPlayer(kind: string, raw: string) {
  const name = cleanName(raw)
  const player = await findPlayer(kind)
  if (player.removedAt) throw new PlayerError('없는 선수입니다')
  await assertFree(player.seasonId, name, player.id)
  await prisma.leaguePlayer.update({ where: { id: player.id }, data: { displayName: name } })
}

export async function removeAiPlayer(kind: string) {
  const player = await findPlayer(kind)
  if (player.removedAt) return
  await prisma.leaguePlayer.update({ where: { id: player.id }, data: { removedAt: new Date() } })
}

/** 삭제를 되돌린다. 10분이 지나면 되돌리지 않는다. */
export async function restoreAiPlayer(kind: string) {
  const player = await findPlayer(kind)
  if (!player.removedAt) return
  if (player.removedAt.getTime() < Date.now() - UNDO_LIMIT_MS) {
    throw new PlayerError('삭제한 지 10분이 지나 되돌릴 수 없습니다.')
  }
  await assertFree(player.seasonId, player.displayName, player.id)
  await prisma.leaguePlayer.update({ where: { id: player.id }, data: { removedAt: null } })
}
