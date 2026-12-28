import { NextResponse } from 'next/server'
import { checkCronSecret } from '@/lib/cron-secret'
import { sanitizeError } from '@/lib/broker/sync-engine'
import { compute } from '@/lib/league/compute'

function parseDay(value: string | null): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) ? date : null
}

const dayKey = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null

// GET /api/league/preview?start=YYYY-MM-DD&end=YYYY-MM-DD — 저장 없이 BOSS·BOSS_FROZEN·SP500을 계산한다.
// 요청 헤더 x-cron-secret = CRON_SECRET 필요.
export async function GET(request: Request) {
  const denied = checkCronSecret(request)
  if (denied) return denied

  const { searchParams } = new URL(request.url)
  const start = parseDay(searchParams.get('start'))
  const end = parseDay(searchParams.get('end'))
  if (!start || !end || start > end) {
    return NextResponse.json({ ok: false, error: 'start, end는 YYYY-MM-DD이고 start <= end' }, { status: 400 })
  }

  try {
    const result = await compute({ start, end })
    const last = new Map(result.players.map(p => [p.kind, p.days[p.days.length - 1]]))
    return NextResponse.json({
      ok: true,
      baseDate: dayKey(result.baseDate),
      lastDate: dayKey(result.lastDate),
      dayCount: result.dates.length,
      indexes: Object.fromEntries([...last].map(([kind, day]) => [kind, day.indexValue])),
      contributions: {
        BOSS: last.get('BOSS')?.contributions ?? [],
        SP500: last.get('SP500')?.contributions ?? [],
      },
      warnings: result.warnings,
    })
  } catch (e) {
    console.error('[league] 미리보기 실패:', sanitizeError(e))
    return NextResponse.json({ ok: false, error: sanitizeError(e) }, { status: 500 })
  }
}
