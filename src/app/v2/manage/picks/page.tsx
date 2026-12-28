import { sanitizeError } from '@/lib/broker/sync-engine'
import { loadAi } from '@/lib/league/admin'
import { buildQuestion } from '@/lib/league/question'
import { pickWindow, type PickPlayer } from '@/lib/league/save-picks'
import { SEASON } from '@/lib/league/season'

import { koDate } from '../../format'
import { LoadError } from '../../league/load-error'
import styles from '../../v2.module.css'
import { PickCard } from './pick-card'

export const dynamic = 'force-dynamic'

const PLAYERS: [PickPlayer, string][] = [
  ['CLAUDE', 'Claude'],
  ['CHATGPT', 'ChatGPT'],
]

async function load() {
  const [ai, ...windows] = await Promise.all([loadAi(), ...PLAYERS.map(([kind]) => pickWindow(kind))])
  return PLAYERS.map(([kind, name], i) => ({ kind, name, current: ai[kind], window: windows[i] }))
}

export default async function V2PicksPage() {
  let cards: Awaited<ReturnType<typeof load>>
  try {
    cards = await load()
  } catch (error) {
    console.error('[v2] AI 선수 종목을 불러오지 못함:', sanitizeError(error))
    return <LoadError what="AI 선수 종목을" reason={sanitizeError(error)} />
  }
  const preSeason = cards.some(c => c.window.state === 'open' && c.window.preSeason)

  return (
    <div className={styles.pg}>
      {preSeason && (
        <p className={styles.hint}>
          {koDate(SEASON.startDate.toISOString().slice(0, 10))} 16:30까지 바꿀 수 있습니다.
        </p>
      )}
      {cards.map(({ kind, name, current, window: period }) => (
        <PickCard
          key={kind}
          player={kind}
          name={name}
          current={current?.picks ?? null}
          closed={
            period.state !== 'closed'
              ? null
              : period.next
                ? `${koDate(period.next)}부터 바꿀 수 있습니다`
                : '이번 시즌은 더 바꿀 수 없습니다'
          }
          applyNote={
            period.state === 'open' && !period.preSeason ? `저장하면 ${koDate(period.start)}부터 적용됩니다` : null
          }
          question={period.state === 'open' ? buildQuestion(period) : ''}
        />
      ))}
    </div>
  )
}
