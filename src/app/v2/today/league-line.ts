import type { LeagueView } from '@/lib/league/view'

import { koDate } from '../format'

export interface LeagueLine {
  /** 순위가 없는 때(시즌 전, 기준일)는 null */
  rank: number | null
  text: string
}

/** 오늘 화면 맨 아래의 리그 한 줄 */
export function leagueLine(view: LeagueView): LeagueLine {
  if (view.state === 'empty') return { rank: null, text: view.message }
  if (view.state === 'base') return { rank: null, text: '오늘 시작' }
  if (view.state === 'before') {
    const left = view.daysLeft > 0 ? `${view.daysLeft}일 남았습니다` : '첫 기록을 기다리고 있습니다'
    return { rank: null, text: `${koDate(view.start)} 시작, ${left}` }
  }

  const boss = view.players.find(p => p.kind === 'BOSS')
  if (!boss) return { rank: null, text: view.title }
  if (view.state === 'ended') return { rank: boss.rank, text: '최종 순위' }

  const rival = boss.rank === 1 ? view.players.find(p => p !== boss) : view.players[0]
  const mine = boss.series.at(-1)
  const theirs = rival?.series.at(-1)
  if (mine == null || theirs == null) return { rank: boss.rank, text: view.title }
  const gap = Math.abs(mine - theirs).toFixed(1)
  return { rank: boss.rank, text: boss.rank === 1 ? `2위보다 ${gap}%p 앞섬` : `1위까지 ${gap}%p` }
}
