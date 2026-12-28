// 서버 시간대와 무관하게 Asia/Seoul 달력 날짜를 계산한다.
const kstFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** 한국 날짜 "YYYY-MM-DD" */
export function kstDateKey(now: Date = new Date()): string {
  return kstFormatter.format(now)
}

/** 한국 날짜의 00:00:00.000Z (스냅샷 date 저장 형식) */
export function kstDayStart(now: Date = new Date()): Date {
  return new Date(`${kstDateKey(now)}T00:00:00.000Z`)
}

/** 한국 날짜가 속한 주의 월요일 00:00:00.000Z */
export function kstWeekMonday(now: Date = new Date()): Date {
  const d = kstDayStart(now)
  const day = d.getUTCDay()
  d.setUTCDate(d.getUTCDate() + (day === 0 ? -6 : 1 - day))
  return d
}
