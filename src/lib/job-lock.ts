// cron과 backfill이 함께 쓰는 잠금. 라우트마다 모듈이 따로 묶여도 공유되도록 globalThis에 둔다.
const globalForLock = globalThis as unknown as { jobRunning?: boolean }

/** 잠금을 얻으면 true. 이미 잠겨 있으면 false. */
export function acquireJobLock(): boolean {
  if (globalForLock.jobRunning) return false
  globalForLock.jobRunning = true
  return true
}

export function releaseJobLock() {
  globalForLock.jobRunning = false
}
