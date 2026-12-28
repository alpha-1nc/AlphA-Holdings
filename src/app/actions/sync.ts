"use server";

import { syncHoldings } from "@/lib/broker/sync-engine";

/** "새로고침" 버튼이 호출하는 on-demand 동기화 (보유 종목만 갱신) */
export async function refreshHoldings() {
  try {
    const result = await syncHoldings("MANUAL");
    return { ok: true as const, ...result };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error("[sync] 실패:", error);
    return { ok: false as const, error };
  }
}
