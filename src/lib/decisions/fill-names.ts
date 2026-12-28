import { prisma } from '@/lib/prisma'
import { kisGet } from '@/lib/broker/kis-client'
import { callBroker } from '@/lib/broker/rate-limit'
import { sanitizeError } from '@/lib/broker/sync-engine'

const MAX_TICKERS = 30

async function findKoreanName(ticker: string): Promise<string | null> {
  const { data } = await callBroker('KIS', () =>
    kisGet(
      'ISA',
      '/uapi/domestic-stock/v1/quotations/search-stock-info',
      { tr_id: 'CTPF1002R', custtype: 'P' },
      { PRDT_TYPE_CD: '300', PDNO: ticker },
    ),
  )
  if (data.rt_cd !== '0') throw new Error(`KIS 종목조회 실패: ${data.msg1}`)
  return data.output?.prdt_abrv_name?.trim() || data.output?.prdt_name?.trim() || null
}

/** 이름 없는 KR 판단 기록의 종목명을 채운다. 실패해도 경고만 남긴다. */
export async function fillKoreanNames() {
  try {
    const targets = await prisma.decision.findMany({
      where: { market: 'KR', name: null },
      select: { ticker: true },
      distinct: ['ticker'],
      take: MAX_TICKERS,
    })

    for (const { ticker } of targets) {
      try {
        const name = await findKoreanName(ticker)
        if (!name) {
          console.warn(`[names] ${ticker} 종목명이 없음`)
          continue
        }
        await prisma.decision.updateMany({ where: { market: 'KR', ticker, name: null }, data: { name } })
      } catch (error) {
        console.warn(`[names] ${ticker} 실패: ${sanitizeError(error)}`)
      }
    }
  } catch (error) {
    console.warn(`[names] 종목명 채우기 실패: ${sanitizeError(error)}`)
  }
}
