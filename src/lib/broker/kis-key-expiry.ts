/** 한투 API 키 만료일. 키를 새로 받으면 여기를 고친다. */
export const KIS_KEY_EXPIRY = {
  KIS: '2027-06-14', // ISA
  KIS_PENSION: '2027-12-28', // 연금
} as const

/** 남은 날이 이 이하면 관리 메뉴 제목에도 알린다. */
export const KIS_KEY_EXPIRY_WARN_DAYS = 30
