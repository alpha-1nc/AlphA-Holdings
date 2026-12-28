import { sanitizeError } from '@/lib/broker/sync-engine'
import { loadPast, type AdminData } from '@/lib/league/admin'

import { percent } from '../../format'
import { LoadError } from '../../league/load-error'
import styles from '../../v2.module.css'

export const dynamic = 'force-dynamic'

export default async function V2SeasonsPage() {
  let past: AdminData['past']
  try {
    past = await loadPast()
  } catch (error) {
    console.error('[v2] 지난 시즌을 불러오지 못함:', sanitizeError(error))
    return <LoadError what="지난 시즌을" reason={sanitizeError(error)} />
  }

  return (
    <div className={styles.pg}>
      {past.length === 0 && <p className={styles.hint}>첫 시즌이 끝나면 최종 순위가 여기에 남습니다.</p>}
      {past.map(season => (
        <section key={season.name} className={`${styles.card} ${styles.sf}`}>
          <h2>
            {season.name} 시즌
            <small>우승 {season.ranking.filter(r => r.rank === 1).map(r => r.name).join(', ')}</small>
          </h2>
          <div className={styles.list}>
            {season.ranking.map(r => (
              <div key={r.name} className={styles.pk}>
                <span>
                  <span className={`${styles.n} ${r.rank === 1 ? styles.g : styles.mu}`}>{r.rank}</span> {r.name}
                </span>
                <b className={styles.n}>{percent(r.ret)}</b>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
