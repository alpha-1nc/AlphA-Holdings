import { sanitizeError } from '@/lib/broker/sync-engine'
import { kstDayStart } from '@/lib/kst-date'
import { loadAiCards, type AiCard } from '@/lib/league/ai-cards'
import { SEASON } from '@/lib/league/season'

import { koDate } from '../../format'
import { LoadError } from '../../league/load-error'
import styles from '../../v2.module.css'
import { PlayerList } from './player-list'

export const dynamic = 'force-dynamic'

export default async function V2PicksPage() {
  let cards: AiCard[]
  try {
    cards = await loadAiCards()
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
      <PlayerList cards={cards} canAdd={kstDayStart() <= SEASON.endDate} />
    </div>
  )
}
