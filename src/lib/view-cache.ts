// 화면에 쓰는 계산 결과의 메모리 캐시. 라우트마다 모듈이 따로 묶여도 공유되도록 globalThis에 둔다.
import { kstDateKey } from '@/lib/kst-date'

const STALE_MS = 10 * 60 * 1000

interface Entry {
  day: string
  /** 성공한 마지막 결과 */
  saved?: { value: unknown; at: number }
  pending?: Promise<unknown>
}

const globalForCache = globalThis as unknown as { viewCache?: Map<string, Entry> }
const entries = (globalForCache.viewCache ??= new Map<string, Entry>())

/** 같은 계산은 하나만 돌린다. 실패는 저장하지 않는다. */
function refresh<T>(entry: Entry, load: () => Promise<T>): Promise<T> {
  entry.pending ??= load()
    .then(value => {
      entry.saved = { value, at: Date.now() }
      return value
    })
    .finally(() => {
      entry.pending = undefined
    })
  return entry.pending as Promise<T>
}

/** 한국 날짜가 바뀌면 새로 계산한다. 오래된 값은 바로 돌려주고 뒤에서 새로 계산한다. */
export function cached<T>(name: string, load: () => Promise<T>): Promise<T> {
  const day = kstDateKey()
  let entry = entries.get(name)
  if (entry?.day !== day) {
    entry = { day }
    entries.set(name, entry)
  }
  const { saved } = entry
  if (!saved) return refresh(entry, load)
  if (Date.now() - saved.at > STALE_MS) {
    refresh(entry, load).catch(error => console.error(`[cache] ${name} 갱신 실패:`, error instanceof Error ? error.message : error))
  }
  return Promise.resolve(saved.value as T)
}

/** 데이터가 바뀌면 부른다. 진행 중이던 계산은 버려진 항목에 남아 다시 저장되지 않는다. */
export function clearViewCache() {
  entries.clear()
}
