const INTERVAL_MS = { TOSS: 300, KIS: 500 }
const DEFAULT_RETRY_MS = 1500
const MAX_RETRIES = 3

const lastCallAt = { TOSS: 0, KIS: 0 }

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/**
 * 증권사별 호출 간격을 지키며 최대 3번 재시도한다.
 * 한투 호출 초과(EGW00201)는 1.5·3·6초, 429는 Retry-After(없으면 1.5초) 뒤.
 */
export async function callBroker<T>(broker: keyof typeof INTERVAL_MS, request: () => Promise<T>): Promise<T> {
  for (let retries = 0; ; retries++) {
    const wait = lastCallAt[broker] + INTERVAL_MS[broker] - Date.now()
    if (wait > 0) await sleep(wait)
    try {
      return await request()
    } catch (error) {
      const { status, retryAfterSec, msgCd } = error as {
        status?: number
        retryAfterSec?: number
        msgCd?: string
      }
      const overLimit = msgCd === 'EGW00201'
      if ((!overLimit && status !== 429) || retries >= MAX_RETRIES) throw error
      if (overLimit) await sleep(DEFAULT_RETRY_MS * 2 ** retries)
      else await sleep(retryAfterSec && retryAfterSec > 0 ? retryAfterSec * 1000 : DEFAULT_RETRY_MS)
    } finally {
      lastCallAt[broker] = Date.now()
    }
  }
}
