import { prisma } from '@/lib/prisma'
import { kstDayStart } from '@/lib/kst-date'

export const SEASON = {
  name: '2027',
  startDate: new Date('2027-01-04T00:00:00.000Z'),
  endDate: new Date('2027-12-31T00:00:00.000Z'),
} as const

export const PLAYERS = {
  BOSS: 'boss',
  BOSS_FROZEN: '가만히 있던 boss',
  CLAUDE: 'Claude',
  CHATGPT: 'ChatGPT',
  SP500: 'S&P500',
  CANDIDATES: '후보 선수',
} as const

export type PlayerKind = keyof typeof PLAYERS
export type SeasonStatus = 'UPCOMING' | 'ACTIVE' | 'ENDED'

/** 시즌과 선수를 없으면 만들고 상태를 오늘(한국 날짜)에 맞춘다. */
export async function ensureSeason() {
  const today = kstDayStart()
  const status: SeasonStatus =
    today < SEASON.startDate ? 'UPCOMING' : today > SEASON.endDate ? 'ENDED' : 'ACTIVE'

  const season = await prisma.season.upsert({
    where: { name: SEASON.name },
    create: { ...SEASON, status },
    update: { status },
  })

  for (const [kind, displayName] of Object.entries(PLAYERS)) {
    await prisma.leaguePlayer.upsert({
      where: { seasonId_kind: { seasonId: season.id, kind } },
      create: { seasonId: season.id, kind, displayName },
      update: {},
    })
  }

  const players = await prisma.leaguePlayer.findMany({ where: { seasonId: season.id } })
  return { ...season, status, players }
}
