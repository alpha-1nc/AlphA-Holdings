import { sanitizeError } from '@/lib/broker/sync-engine'
import { buildDecisions } from '@/lib/decisions/build-decisions'
import { buildSkips } from '@/lib/decisions/build-skips'
import { saveScores } from '@/lib/decisions/score'
import { collectFx } from '@/lib/market/collect-fx'

/** 매수·매도 → 안 삼 → 환율 → 3개월·1년 점수 순서. 환율 실패는 경고만 남긴다. */
export async function updateDecisions(names?: Map<string, string>) {
  const decisions = await buildDecisions(names)
  const skips = await buildSkips()
  let fxRates = 0
  try {
    fxRates = await collectFx()
  } catch (error) {
    console.warn(`[fx] 환율 수집 실패: ${sanitizeError(error)}`)
  }
  const scores = await saveScores()
  return { decisions, skips, fxRates, scores }
}
