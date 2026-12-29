import { prisma } from '@/lib/prisma'
import { kstDayStart } from '@/lib/kst-date'
import { AI_WHERE, quarterOf } from './players'
import { SEASON } from './season'

/**
 * 점검이 필요한 AI 선수.
 * 시즌 중이고 첫 분기가 아니며, 구성이 있는데 이번 분기에 적용일이 드는 답변과 구성이 없는 선수
 */
export async function playersNeedingReview(): Promise<{ kind: string; name: string }[]> {
  const today = kstDayStart()
  const { from, to } = quarterOf(today)
  if (today < SEASON.startDate || today > SEASON.endDate || from <= SEASON.startDate) return []

  const thisQuarter = { effectiveFrom: { gte: from, lt: to } }
  const players = await prisma.leaguePlayer.findMany({
    where: {
      season: { name: SEASON.name },
      ...AI_WHERE,
      answers: { none: thisQuarter },
      AND: [{ positions: { some: {} } }, { positions: { none: thisQuarter } }],
    },
    orderBy: { createdAt: 'asc' },
  })
  return players.map(p => ({ kind: p.kind, name: p.displayName }))
}
