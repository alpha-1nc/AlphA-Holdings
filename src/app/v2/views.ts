// 화면에서 쓰는 캐시된 조회. 알림과 매일 작업은 원래 함수를 직접 부른다.
import { sanitizeError } from '@/lib/broker/sync-engine'
import { getLeagueView } from '@/lib/league/view'
import { getTodayView } from '@/lib/today/view'
import { cached } from '@/lib/view-cache'

import { loadSummary } from './judge/summary'

export const cachedTodayView = () => cached('today', getTodayView)
export const cachedLeagueView = () => cached('league', getLeagueView)
export const cachedSummary = () => cached('summary', loadSummary)

/** 세 결과를 미리 계산해 둔다. 실패해도 던지지 않는다. */
export async function warmViews() {
  const results = await Promise.allSettled([cachedTodayView(), cachedLeagueView(), cachedSummary()])
  for (const result of results) {
    if (result.status === 'rejected') console.error('[cache] 미리 계산 실패:', sanitizeError(result.reason))
  }
}
