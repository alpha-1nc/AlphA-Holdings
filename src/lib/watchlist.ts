import { prisma } from '@/lib/prisma'

/** 동기화 프로필의 관심종목(삭제하지 않은 것). WatchlistItem.profileId에는 Profile.label이 저장된다. */
export async function findSyncWatchlist() {
  const profile = await prisma.profile.findUnique({
    where: { id: process.env.SYNC_PROFILE_ID! },
    select: { label: true },
  })
  if (!profile) throw new Error('SYNC_PROFILE_ID에 해당하는 Profile이 없음')

  return prisma.watchlistItem.findMany({
    where: { profileId: profile.label, removedAt: null },
    orderBy: { addedAt: 'asc' },
  })
}
