import { sanitizeError } from '@/lib/broker/sync-engine'
import { loadBrokers, type AdminData } from '@/lib/league/admin'

import { koDate, koTime } from '../../format'
import { LoadError } from '../../league/load-error'
import styles from '../../v2.module.css'

export const dynamic = 'force-dynamic'

export default async function V2BrokersPage() {
  let brokers: AdminData['brokers']
  try {
    brokers = await loadBrokers()
  } catch (error) {
    console.error('[v2] 증권사 연결을 불러오지 못함:', sanitizeError(error))
    return <LoadError what="증권사 연결을" reason={sanitizeError(error)} />
  }

  return (
    <div className={styles.pg}>
      {brokers.map(b => (
        <div key={b.label} className={styles.pk}>
          <span>
            {b.label}
            {b.lastOk && <small>{koTime(b.lastOk)}에 불러옴</small>}
            {b.expiry && (
              <small>
                키 만료 {b.expiry.date.slice(0, 4)}년 {koDate(b.expiry.date)}
              </small>
            )}
          </span>
          <span className={`${styles.state} ${b.failed ? styles.dn : styles.mu}`}>
            {b.failed ? '실패' : b.lastOk ? '정상' : '기록 없음'}
          </span>
        </div>
      ))}
    </div>
  )
}
