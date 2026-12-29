import { NextResponse } from 'next/server'
import { checkCronSecret } from '@/lib/cron-secret'
import { sanitizeError } from '@/lib/broker/sync-engine'
import { isAiKind, type PlayerKind } from '@/lib/league/players'
import { savePicks } from '@/lib/league/save-picks'
import { clearViewCache } from '@/lib/view-cache'

// POST /api/league/picks — AI 선수의 종목 구성을 등록한다. 본문 { player, text, dryRun }
// 요청 헤더 x-cron-secret = CRON_SECRET 필요.
export async function POST(request: Request) {
  const denied = checkCronSecret(request)
  if (denied) return denied

  const body = await request.json().catch(() => null)
  const { player, text, dryRun = false } = body ?? {}
  if (typeof player !== 'string' || !isAiKind(player) || typeof text !== 'string' || typeof dryRun !== 'boolean') {
    return NextResponse.json(
      { ok: false, error: '본문은 { player: "CLAUDE" | "CHATGPT" | "AI_…", text: string, dryRun: boolean }' },
      { status: 400 },
    )
  }

  try {
    const result = await savePicks({ player: player as PlayerKind, text, dryRun })
    if (result.ok && !dryRun) clearViewCache()
    return NextResponse.json(result, { status: result.ok ? 200 : 400 })
  } catch (e) {
    console.error('[league] 종목 등록 실패:', sanitizeError(e))
    return NextResponse.json({ ok: false, error: sanitizeError(e) }, { status: 500 })
  }
}
