/** "2027-01-04" → "1월 4일" */
export function koDate(key: string): string {
  const [, month, day] = key.split('-').map(Number)
  return `${month}월 ${day}일`
}

const seoulYear = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric' })

/** "2027-01-06" → "1월 6일 (수)", 올해가 아니면 앞에 "2027년 " */
export function koDateDay(key: string): string {
  const year = Number(key.slice(0, 4))
  const weekday = '일월화수목금토'[new Date(`${key}T00:00:00Z`).getUTCDay()]
  const text = `${koDate(key)} (${weekday})`
  return year === Number(seoulYear.format(new Date())) ? text : `${year}년 ${text}`
}

const signed = (value: number) => {
  const rounded = Math.round(value * 10) / 10
  return `${rounded < 0 ? '−' : '+'}${Math.abs(rounded).toFixed(1)}`
}

/** 달러는 $351.54, 원화는 ₩27,630 */
export function price(value: number, currency: string): string {
  const digits = currency === 'KRW' ? 0 : 2
  const text = value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return `${currency === 'KRW' ? '₩' : '$'}${text}`
}

export const percent = (value: number) => `${signed(value)}%`
export const points = (value: number) => `${signed(value)}%p`

const kst = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function kstParts(iso: string) {
  const parts = kst.formatToParts(new Date(iso))
  return (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)!.value
}

/** 저장 시각 → 한국 날짜 "1월 4일" */
export function koDay(iso: string): string {
  const get = kstParts(iso)
  return `${Number(get('month'))}월 ${Number(get('day'))}일`
}

/** 저장 시각 → 한국 시간 "1월 4일 16:30" */
export function koTime(iso: string): string {
  const get = kstParts(iso)
  return `${koDay(iso)} ${get('hour')}:${get('minute')}`
}
