import { sanitizeError } from '@/lib/broker/sync-engine'
import { getLeaguePreview, getLeagueView, type LeagueView } from '@/lib/league/view'

import { LeagueScreen } from './league-screen'
import { LoadError } from './load-error'

export const dynamic = 'force-dynamic'

export default async function V2LeaguePage({
  searchParams,
}: {
  searchParams: Promise<{ preview?: string | string[] }>
}) {
  const { preview } = await searchParams
  let view: LeagueView
  try {
    view = typeof preview === 'string' ? await getLeaguePreview(preview) : await getLeagueView()
  } catch (error) {
    console.error('[v2] 리그를 불러오지 못함:', sanitizeError(error))
    return <LoadError reason={sanitizeError(error)} />
  }
  return <LeagueScreen view={view} />
}
