import { leagueLine } from '@/app/v2/today/league-line'
import { KIS_KEY_EXPIRY, KIS_KEY_EXPIRY_WARN_DAYS } from '@/lib/broker/kis-key-expiry'
import { kstDateKey, kstDayStart } from '@/lib/kst-date'
import { quarterOf } from '@/lib/league/players'
import { playersNeedingReview } from '@/lib/league/review'
import { getLeagueView } from '@/lib/league/view'
import { prisma } from '@/lib/prisma'
import type { NotificationKind } from './kinds'
import { getVapid, sendPush, type PushPayload } from './send'

const DAY_MS = 24 * 60 * 60 * 1000
const URGENT_DAYS = 7
/** 한국 시각. 이 뒤의 호출에서 기록 실패를 알린다. */
const FAILURE_CHECK_FROM = '16:50'

const STEP_NAMES = {
  DAILY: '일별 기록',
  ORDERS: '체결 내역',
  PRICES: '종가',
  DECISIONS: '판단',
  LEAGUE: '리그',
} as const
type Step = keyof typeof STEP_NAMES

const KEY_NAMES: Record<keyof typeof KIS_KEY_EXPIRY, string> = { KIS: 'ISA', KIS_PENSION: '연금' }

/** key는 NotificationLog에 남는다. */
type Notice = Omit<PushPayload, 'tag'> & { key: string }

interface Context {
  today: string
  monday: boolean
  time: string
}

const kstTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

async function succeededSteps(today: string) {
  const logs = await prisma.syncLog.findMany({
    where: { dateKey: today, ok: true, source: { in: Object.keys(STEP_NAMES) } },
    select: { source: true },
  })
  return new Set(logs.map(log => log.source))
}

/** 그 분기의 첫 알림은 바로, 그 뒤에는 월요일마다 */
async function reviewNotices({ today, monday }: Context): Promise<Notice[]> {
  const players = await playersNeedingReview()
  if (players.length === 0) return []

  const { from } = quarterOf(kstDayStart())
  const quarter = `review:${from.toISOString().slice(0, 7)}:`
  if (!monday && (await prisma.notificationLog.findFirst({ where: { key: { startsWith: quarter } } }))) return []
  return [
    {
      key: `${quarter}${today}`,
      title: 'AI 종목을 점검할 때입니다',
      body: `남은 선수: ${players.map(p => p.name).join(', ')}`,
      url: '/v2/manage/picks',
    },
  ]
}

async function rankNotices({ today, monday }: Context): Promise<Notice[]> {
  if (!monday || !(await succeededSteps(today)).has('LEAGUE')) return []

  const view = await getLeagueView()
  if (view.state !== 'running') return []
  // change는 7일 전 이하의 가장 최근 순위와 비교한 값이고, 기준일과는 비교하지 않는다.
  const boss = view.players.find(p => p.kind === 'BOSS')
  if (!boss?.change) return []
  return [
    {
      key: `rank:${today}`,
      title: `${boss.rank + boss.change}위에서 ${boss.rank}위로 ${boss.change > 0 ? '올랐습니다' : '내려갔습니다'}`,
      body: leagueLine(view).text,
      url: '/v2/league',
    },
  ]
}

async function failureNotices({ today, time }: Context): Promise<Notice[]> {
  if (time < FAILURE_CHECK_FROM) return []

  const done = await succeededSteps(today)
  const failed = (Object.keys(STEP_NAMES) as Step[]).filter(step => !done.has(step))
  if (failed.length === 0) return []
  return [
    {
      key: `failure:${today}`,
      title: '오늘 기록이 저장되지 않았습니다',
      body: failed.map(step => STEP_NAMES[step]).join(', '),
      url: '/v2/manage/brokers',
    },
  ]
}

async function expiryNotices(): Promise<Notice[]> {
  const today = kstDayStart().getTime()
  return (Object.keys(KIS_KEY_EXPIRY) as (keyof typeof KIS_KEY_EXPIRY)[]).flatMap(source => {
    const date = KIS_KEY_EXPIRY[source]
    const days = Math.round((new Date(`${date}T00:00:00.000Z`).getTime() - today) / DAY_MS)
    if (days > KIS_KEY_EXPIRY_WARN_DAYS) return []

    const [year, month, day] = date.split('-').map(Number)
    const when = days > 0 ? `${days}일 뒤 만료됩니다` : days === 0 ? '오늘 만료됩니다' : '만료됐습니다'
    return [
      {
        key: `expiry:${source}:${date}:${days <= URGENT_DAYS ? URGENT_DAYS : KIS_KEY_EXPIRY_WARN_DAYS}`,
        title: `${KEY_NAMES[source]} 키가 ${when}`,
        body: `만료일 ${year}년 ${month}월 ${day}일`,
        url: '/v2/manage/brokers',
      },
    ]
  })
}

/** 하나라도 전달에 성공했을 때만 보낸 것으로 남긴다. */
async function deliver({ key, ...notice }: Notice) {
  if (await prisma.notificationLog.findUnique({ where: { key } })) return
  const subscriptions = await prisma.pushSubscription.findMany()
  const results = await Promise.all(subscriptions.map(s => sendPush(s, { ...notice, tag: key })))
  for (const result of results) {
    if (!result.ok) console.error(`[push] ${key} 발송 실패: ${result.reason}`)
  }
  if (results.some(r => r.ok)) await prisma.notificationLog.create({ data: { key } })
}

/** 끈 종류. 설정을 읽지 못하면 모두 켜진 것으로 본다. */
async function disabledKinds() {
  try {
    const rows = await prisma.notificationSetting.findMany({ where: { enabled: false }, select: { kind: true } })
    return new Set(rows.map(row => row.kind))
  } catch (error) {
    console.error('[push] 알림 설정 확인 실패:', error instanceof Error ? error.name : 'unknown')
    return new Set<string>()
  }
}

/** 매일 작업의 끝에서 부른다. 예외를 던지지 않는다. */
export async function runNotifications(now: Date) {
  // 오류 내용에는 endpoint나 키가 섞일 수 있어 이름만 남긴다.
  const logFailure = (label: string, error: unknown) =>
    console.error(`[push] ${label} 확인 실패:`, error instanceof Error ? error.name : 'unknown')
  try {
    if (!getVapid() || (await prisma.pushSubscription.count()) === 0) return
  } catch (error) {
    return logFailure('구독', error)
  }

  const context: Context = {
    today: kstDateKey(now),
    monday: kstDayStart(now).getUTCDay() === 1,
    time: kstTime.format(now),
  }
  const checks: [NotificationKind, string, (context: Context) => Promise<Notice[]>][] = [
    ['review', '종목점검', reviewNotices],
    ['rank', '순위', rankNotices],
    ['failure', '기록실패', failureNotices],
    ['expiry', '키만료', expiryNotices],
  ]
  const off = await disabledKinds()
  for (const [kind, label, check] of checks) {
    if (off.has(kind)) continue
    try {
      for (const notice of await check(context)) await deliver(notice)
    } catch (error) {
      logFailure(label, error)
    }
  }
}
