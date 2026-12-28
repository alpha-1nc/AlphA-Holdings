import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { recordDailySnapshot, syncHoldings, writeSyncLog } from '@/lib/broker/sync-engine'
import { kstDateKey } from '@/lib/kst-date'

// GET /api/cron — 서버 cron이 호출하는 EOD 동기화 + 일별·주간 스냅샷
// 서버 crontab은 UTC: 07:30, 07:40, 07:50 (한국 16:30, 16:40, 16:50)에 호출한다.
// 오늘(한국 날짜) 이미 성공했으면 건너뛴다. 요청 헤더 x-cron-secret = CRON_SECRET 필요.
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json({ ok: false, error: 'CRON_SECRET 미설정' }, { status: 500 })
  }
  if (request.headers.get('x-cron-secret') !== secret) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const done = await prisma.syncLog.findFirst({
      where: { dateKey: kstDateKey(), source: 'DAILY', ok: true },
    })
    if (done) return NextResponse.json({ ok: true, skipped: true })

    const result = await syncHoldings('CRON')
    await recordDailySnapshot(result.usdRate)
    await writeSyncLog('CRON', 'DAILY')
    return NextResponse.json({ ok: true, ...result })
  } catch (e: any) {
    console.error('[cron] 실패:', e.message)
    await writeSyncLog('CRON', 'DAILY', e)
    return NextResponse.json({ ok: false, error: e.message }, { status: 500 })
  }
}
