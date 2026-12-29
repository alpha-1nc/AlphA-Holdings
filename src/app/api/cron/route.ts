import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import {
  recordDailySnapshot,
  sanitizeError,
  syncHoldings,
  writeSyncLog,
} from '@/lib/broker/sync-engine'
import { collectOrders } from '@/lib/broker/collect-orders'
import { collectPrices } from '@/lib/market/collect-prices'
import { updateDecisions } from '@/lib/decisions/update-decisions'
import { runLeague } from '@/lib/league/run-league'
import { checkCronSecret } from '@/lib/cron-secret'
import { acquireJobLock, releaseJobLock } from '@/lib/job-lock'
import { kstDateKey } from '@/lib/kst-date'
import { runNotifications } from '@/lib/push/notify'
import { clearViewCache } from '@/lib/view-cache'
import { warmViews } from '@/app/v2/views'

const STEPS = ['DAILY', 'ORDERS', 'PRICES', 'DECISIONS', 'LEAGUE'] as const

type StepResult = { ok: boolean; skipped?: boolean; error?: string; [key: string]: unknown }

// GET /api/cron — 서버 cron이 호출하는 EOD 동기화 + 일별·주간 스냅샷 + 체결·종가·판단 수집 + 리그 계산
// 서버 crontab은 UTC: 07:30, 07:40, 07:50 (한국 16:30, 16:40, 16:50)에 호출한다.
// 단계별로 오늘(한국 날짜) 성공 기록이 없는 것만 실행한다. 요청 헤더 x-cron-secret = CRON_SECRET 필요.
export async function GET(request: Request) {
  const denied = checkCronSecret(request)
  if (denied) return denied

  if (!acquireJobLock()) {
    return NextResponse.json({ ok: false, error: '이미 실행 중' }, { status: 409 })
  }
  const startedAt = new Date()
  try {
    return await runCron()
  } finally {
    // 일부만 성공했어도 비운다. 미리 계산은 기다리지 않는다.
    clearViewCache()
    void warmViews()
    // 건너뛰거나 일찍 끝나도 확인한다. 알림의 실패는 응답에 영향을 주지 않는다.
    await runNotifications(startedAt)
    releaseJobLock()
  }
}

async function runCron() {
  let done: Set<string>
  try {
    const logs = await prisma.syncLog.findMany({
      where: { dateKey: kstDateKey(), ok: true, source: { in: [...STEPS] } },
      select: { source: true },
    })
    done = new Set(logs.map(log => log.source))
  } catch (e) {
    console.error('[cron] SyncLog 조회 실패:', sanitizeError(e))
    return NextResponse.json({ ok: false, error: sanitizeError(e) }, { status: 500 })
  }
  if (STEPS.every(step => done.has(step))) return NextResponse.json({ ok: true, skipped: true })

  const steps: Record<string, StepResult> = {}
  let synced = {}

  if (done.has('DAILY')) {
    steps.DAILY = { ok: true, skipped: true }
  } else {
    try {
      const result = await syncHoldings('CRON')
      await recordDailySnapshot(result.usdRate)
      await writeSyncLog('CRON', 'DAILY')
      synced = result
      steps.DAILY = { ok: true }
    } catch (e) {
      console.error('[cron] DAILY 실패:', sanitizeError(e))
      await writeSyncLog('CRON', 'DAILY', e)
      return NextResponse.json({ ok: false, error: sanitizeError(e) }, { status: 500 })
    }
  }

  async function runStep(step: (typeof STEPS)[number], run: () => Promise<object>) {
    if (done.has(step)) {
      steps[step] = { ok: true, skipped: true }
      return
    }
    try {
      const result = await run()
      await writeSyncLog('CRON', step)
      steps[step] = { ok: true, ...result }
    } catch (e) {
      console.error(`[cron] ${step} 실패:`, sanitizeError(e))
      await writeSyncLog('CRON', step, e)
      steps[step] = { ok: false, error: sanitizeError(e) }
    }
  }

  // ORDERS를 건너뛴 호출에서는 비어 있다. 응답에는 넣지 않는다.
  let names: Map<string, string> | undefined
  await runStep('ORDERS', async () => {
    const { names: orderNames, ...result } = await collectOrders({ full: false })
    names = orderNames
    return result
  })
  await runStep('PRICES', () => collectPrices({ full: false }))
  if (steps.ORDERS.ok && steps.PRICES.ok) {
    await runStep('DECISIONS', async () => {
      const { decisions, ...rest } = await updateDecisions(names)
      return { ...decisions, ...rest }
    })
  } else {
    steps.DECISIONS = { ok: false, skipped: true }
  }
  if (steps.DAILY.ok && steps.PRICES.ok) {
    await runStep('LEAGUE', () => runLeague())
  } else {
    steps.LEAGUE = { ok: false, skipped: true }
  }

  const ok = Object.values(steps).every(step => step.ok)
  return NextResponse.json({ ok, ...synced, steps }, { status: ok ? 200 : 500 })
}
