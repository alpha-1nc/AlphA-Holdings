import { getKisAccessToken, getKisCredentials, type KisAccount } from './kis-token'
import { callBroker } from './rate-limit'

export { isKisPensionConfigured, type KisAccount } from './kis-token'

const KIS_BASE = 'https://openapi.koreainvestment.com:9443'

export class KisApiError extends Error {
  status: number
  retryAfterSec?: number
  msgCd?: string

  constructor(status: number, path: string, retryAfterSec?: number, msgCd?: string) {
    super(`KIS API 오류 ${status}: ${path}${msgCd ? ` (${msgCd})` : ''}`)
    this.name = 'KisApiError'
    this.status = status
    this.retryAfterSec = retryAfterSec
    this.msgCd = msgCd
  }
}

/** trCont는 다음 페이지 여부를 알려 주는 응답 헤더 tr_cont */
export async function kisGet(
  account: KisAccount,
  path: string,
  headers: Record<string, string>,
  params: Record<string, string>,
) {
  const token = await getKisAccessToken(account)
  const { appKey, appSecret } = getKisCredentials(account)
  const url = new URL(`${KIS_BASE}${path}`)
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v))

  const res = await fetch(url.toString(), {
    method: 'GET',
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'authorization': `Bearer ${token}`,
      'appkey': appKey,
      'appsecret': appSecret,
      ...headers,
    },
  })
  // 호출 초과(EGW00201)는 HTTP 500으로도 오므로 상태보다 본문을 먼저 본다.
  const body = await res.json().catch(() => null)
  if (body?.msg_cd === 'EGW00201') throw new KisApiError(res.status, path, undefined, body.msg_cd)
  if (!res.ok) {
    const retryAfterSec = Number.parseInt(res.headers.get('retry-after') ?? '', 10)
    throw new KisApiError(res.status, path, Number.isFinite(retryAfterSec) ? retryAfterSec : undefined)
  }
  if (body === null) throw new Error(`KIS 응답이 JSON이 아님: ${path}`)
  return { data: body, trCont: res.headers.get('tr_cont') ?? '' }
}

// 잔고 조회 (TTTC8434R)
export async function getKisHoldings(account: KisAccount) {
  const { cano, acntPrdtCd } = getKisCredentials(account)
  const { data } = await callBroker('KIS', () => kisGet(
    account,
    '/uapi/domestic-stock/v1/trading/inquire-balance',
    { tr_id: 'TTTC8434R', custtype: 'P' },
    {
      CANO: cano,
      ACNT_PRDT_CD: acntPrdtCd,
      AFHR_FLPR_YN: 'N',
      OFL_YN: '',
      INQR_DVSN: '00',
      UNPR_DVSN: '01',
      FUND_STTL_ICLD_YN: 'N',
      FNCG_AMT_AUTO_RDPT_YN: 'N',
      PRCS_DVSN: '00',
      CTX_AREA_FK100: '',
      CTX_AREA_NK100: '',
    }
  ))

  if (data.rt_cd !== '0') {
    throw new Error(`KIS 잔고조회 실패: ${data.msg1}`)
  }

  return {
    holdings: data.output1 as any[],   // 종목별
    summary: data.output2?.[0] as any, // 계좌 요약
  }
}
