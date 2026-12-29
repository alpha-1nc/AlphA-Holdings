import type { Prisma } from '@/generated/prisma'

/** 이름이 정해진 선수. AI 선수의 이름은 DB의 displayName을 쓴다. */
export const PLAYERS = {
  BOSS: 'AlphA Holdings',
  BOSS_FROZEN: '가만히 둔 Holdings',
  SP500: 'S&P500',
  CANDIDATES: '후보 선수',
} as const

/** 시즌을 처음 만들 때 함께 넣는 AI 선수 */
export const DEFAULT_AI = { CLAUDE: 'Claude', CHATGPT: 'ChatGPT' } as const

export type PlayerKind = keyof typeof PLAYERS | keyof typeof DEFAULT_AI | `AI_${string}`

export const isAiKind = (kind: string) => Object.hasOwn(DEFAULT_AI, kind) || kind.startsWith('AI_')

/** 삭제하지 않은 AI 선수 */
export const AI_WHERE = {
  removedAt: null,
  OR: [{ kind: { in: Object.keys(DEFAULT_AI) } }, { kind: { startsWith: 'AI_' } }],
} satisfies Prisma.LeaguePlayerWhereInput

export const playerName = (kind: string, displayName: string) =>
  isAiKind(kind) ? displayName : PLAYERS[kind as keyof typeof PLAYERS]

const group = (kind: string) =>
  isAiKind(kind) ? 1 : ({ BOSS: 0, SP500: 2, CANDIDATES: 3, BOSS_FROZEN: 4 }[kind] ?? 5)

/** boss, AI 선수(만든 순서), S&P500, 후보 선수, 가만히 있던 boss */
export function sortRoster<T extends { kind: string; createdAt?: Date }>(players: T[]): T[] {
  return [...players].sort(
    (a, b) => group(a.kind) - group(b.kind) || (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
  )
}

/** date가 속한 분기의 첫날과 다음 분기의 첫날 */
export function quarterOf(date: Date) {
  const year = date.getUTCFullYear()
  const month = Math.floor(date.getUTCMonth() / 3) * 3
  return { from: new Date(Date.UTC(year, month, 1)), to: new Date(Date.UTC(year, month + 3, 1)) }
}
