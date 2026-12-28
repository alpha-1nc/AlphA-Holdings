export const KINDS = [
  { key: 'all', label: '전체', empty: '이 해에는 판단한 기록이 없습니다' },
  { key: 'buy', label: '매수', empty: '이 해에는 매수한 기록이 없습니다' },
  { key: 'sell', label: '매도', empty: '이 해에는 매도한 기록이 없습니다' },
  { key: 'skip', label: '안 삼', empty: '이 해에는 안 산 기록이 없습니다' },
] as const

export type KindKey = (typeof KINDS)[number]['key']

export const toKind = (value: unknown): KindKey => KINDS.find(k => k.key === value)?.key ?? 'all'
