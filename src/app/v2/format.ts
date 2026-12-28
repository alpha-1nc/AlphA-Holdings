/** "2027-01-04" → "1월 4일" */
export function koDate(key: string): string {
  const [, month, day] = key.split('-').map(Number)
  return `${month}월 ${day}일`
}

const signed = (value: number) => {
  const rounded = Math.round(value * 10) / 10
  return `${rounded < 0 ? '−' : '+'}${Math.abs(rounded).toFixed(1)}`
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
