import { sanitizeError } from '@/lib/broker/sync-engine'
import { loadCandidates, type AdminData } from '@/lib/league/admin'

import { LoadError } from '../../league/load-error'
import { Candidates } from './candidates'

export const dynamic = 'force-dynamic'

export default async function V2CandidatesPage() {
  let items: AdminData['candidates']
  try {
    items = await loadCandidates()
  } catch (error) {
    console.error('[v2] 후보 종목을 불러오지 못함:', sanitizeError(error))
    return <LoadError what="후보 종목을" reason={sanitizeError(error)} />
  }
  return <Candidates items={items} />
}
