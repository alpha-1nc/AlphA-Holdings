export type Market = 'US' | 'KR'

const TIME_ZONE: Record<Market, string> = { US: 'America/New_York', KR: 'Asia/Seoul' }
/** 이 시각(현지, 분) 이후에만 그날 종가를 확정으로 본다. */
const FINAL_MINUTE: Record<Market, number> = { US: 16 * 60 + 15, KR: 15 * 60 + 45 }

export function normalizeTicker(ticker: string): string {
  return ticker.replace(/\.(KS|KQ)$/i, '')
}

/** 통화 정보가 없는 종목의 시장 추정: 숫자로 시작하는 6자리는 KR */
export function guessMarket(ticker: string): Market {
  return /^\d[0-9A-Z]{5}$/.test(ticker) ? 'KR' : 'US'
}

function zonedParts(date: Date, market: Market) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE[market],
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)!.value
  return {
    key: `${get('year')}-${get('month')}-${get('day')}`,
    minute: Number(get('hour')) * 60 + Number(get('minute')),
  }
}

/** 해당 시장의 달력 날짜를 T00:00:00.000Z로 (DailyPrice·Decision 저장 형식) */
export function marketDay(date: Date, market: Market): Date {
  return new Date(`${zonedParts(date, market).key}T00:00:00.000Z`)
}

/** day(marketDay 형식)의 장이 끝났는지 */
export function isDayFinished(day: Date, market: Market, now: Date = new Date()): boolean {
  const current = zonedParts(now, market)
  const key = day.toISOString().slice(0, 10)
  return key < current.key || (key === current.key && current.minute >= FINAL_MINUTE[market])
}
