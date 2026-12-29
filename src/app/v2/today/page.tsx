import { sanitizeError } from '@/lib/broker/sync-engine'
import { kstDateKey } from '@/lib/kst-date'
import type { TodayAccount } from '@/lib/today/view'

import { LoadError } from '../league/load-error'
import { cachedLeagueView, cachedTodayView } from '../views'
import { leagueLine, type LeagueLine } from './league-line'
import { TodayScreen } from './today-screen'

export const dynamic = 'force-dynamic'

async function loadLeagueLine(): Promise<LeagueLine> {
  try {
    return leagueLine(await cachedLeagueView())
  } catch (error) {
    console.error('[v2] 리그를 불러오지 못함:', sanitizeError(error))
    return { rank: null, text: '리그를 불러오지 못했습니다' }
  }
}

export default async function V2TodayPage() {
  const league = loadLeagueLine()
  let accounts: TodayAccount[]
  try {
    accounts = await cachedTodayView()
  } catch (error) {
    console.error('[v2] 오늘 화면을 불러오지 못함:', sanitizeError(error))
    return <LoadError what="투자금을" reason={sanitizeError(error)} />
  }
  return <TodayScreen accounts={accounts} today={kstDateKey()} league={await league} />
}
