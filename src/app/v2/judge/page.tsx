import { sanitizeError } from '@/lib/broker/sync-engine'

import { LoadError } from '../league/load-error'
import { JudgeScreen } from './judge-screen'
import { cachedSummary } from '../views'
import type { Summary } from './summary'

export const dynamic = 'force-dynamic'

export default async function V2JudgePage() {
  let summary: Summary
  try {
    summary = await cachedSummary()
  } catch (error) {
    console.error('[v2] 판단 기록을 불러오지 못함:', sanitizeError(error))
    return <LoadError what="판단 기록을" reason={sanitizeError(error)} />
  }
  return <JudgeScreen summary={summary} />
}
