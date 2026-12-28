import { prisma } from '@/lib/prisma'

const KIS_BASE = 'https://openapi.koreainvestment.com:9443'

export type KisAccount = 'ISA' | 'PENSION'

export function getKisCredentials(account: KisAccount) {
  if (account === 'PENSION') {
    return {
      appKey: process.env.KIS_PENSION_APP_KEY!,
      appSecret: process.env.KIS_PENSION_APP_SECRET!,
      cano: process.env.KIS_PENSION_CANO!,
      acntPrdtCd: process.env.KIS_PENSION_ACNT_PRDT_CD!,
      tokenSource: 'KIS_PENSION' as const,
    }
  }
  return {
    appKey: process.env.KIS_APP_KEY!,
    appSecret: process.env.KIS_APP_SECRET!,
    cano: process.env.KIS_CANO!,
    acntPrdtCd: process.env.KIS_ACNT_PRDT_CD!,
    tokenSource: 'KIS' as const,
  }
}

export function isKisPensionConfigured(): boolean {
  const { appKey, appSecret, cano, acntPrdtCd } = getKisCredentials('PENSION')
  return Boolean(appKey && appSecret && cano && acntPrdtCd)
}

export async function getKisAccessToken(account: KisAccount): Promise<string> {
  const { appKey, appSecret, tokenSource } = getKisCredentials(account)
  const cached = await prisma.brokerToken.findUnique({
    where: { source: tokenSource }
  })

  if (cached && cached.expiresAt > new Date(Date.now() + 5 * 60 * 1000)) {
    return cached.accessToken
  }

  const res = await fetch(`${KIS_BASE}/oauth2/tokenP`, {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      appkey: appKey,
      appsecret: appSecret,
    }),
  })

  if (!res.ok) {
    const err = await res.json()
    throw new Error(`KIS 토큰 발급 실패: ${JSON.stringify(err)}`)
  }

  const data = await res.json()
  if (!data.access_token) {
    throw new Error(`KIS 토큰 없음: ${JSON.stringify(data)}`)
  }

  // KIS 토큰 만료: expires_in(초) 또는 기본 24시간
  const expiresIn = data.expires_in ?? 86400
  const expiresAt = new Date(Date.now() + expiresIn * 1000)

  await prisma.brokerToken.upsert({
    where: { source: tokenSource },
    create: { source: tokenSource, accessToken: data.access_token, expiresAt },
    update: { accessToken: data.access_token, expiresAt },
  })

  return data.access_token
}
