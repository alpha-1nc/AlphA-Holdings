import { NextResponse } from 'next/server'

import { getVapid } from '@/lib/push/send'

// 빌드 시점에 값이 고정되지 않도록 항상 실행 중에 읽는다.
export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json({ publicKey: getVapid()?.publicKey ?? null }, { headers: { 'Cache-Control': 'no-store' } })
}
