"use server";

import { prisma } from "@/lib/prisma";
import { getProfileLabel } from "@/lib/profile";
import type { WorkspaceProfile } from "@/lib/profile";
import { revalidatePath } from "next/cache";
import { clearViewCache } from "@/lib/view-cache";

function revalidateWatchlist() {
  clearViewCache();
  revalidatePath("/watchlist");
  revalidatePath("/v2/today");
  revalidatePath("/v2/league");
  revalidatePath("/v2/manage/candidates");
}

export async function getWatchlistItems(profileId: WorkspaceProfile) {
  const label = getProfileLabel(profileId);
  return prisma.watchlistItem.findMany({
    where: { profileId: label, removedAt: null },
    orderBy: { addedAt: "desc" },
  });
}

export async function addWatchlistItem(
  profileId: WorkspaceProfile,
  data: {
    ticker: string;
    companyName: string;
    interestReason?: string;
    riskNotes?: string;
    tag?: string;
  }
) {
  const label = getProfileLabel(profileId);
  const ticker = data.ticker.trim().toUpperCase();
  const payload = {
    companyName: data.companyName.trim(),
    tag: data.tag ?? "관심",
    interestReason: data.interestReason?.trim() || null,
    riskNotes: data.riskNotes?.trim() || null,
  };

  const where = { profileId_ticker: { profileId: label, ticker } };
  const existing = await prisma.watchlistItem.findUnique({ where, select: { removedAt: true } });
  // 지웠던 종목을 다시 추가하면 지금 새로 더한 것으로 본다.
  const revived = existing?.removedAt ? { removedAt: null, addedAt: new Date(), addedPrice: null, addedCurrency: null } : {};

  await prisma.watchlistItem.upsert({
    where,
    create: { profileId: label, ticker, ...payload, logoUrl: null },
    update: { ...payload, ...revived, logoUrl: null, updatedAt: new Date() },
  });
  revalidateWatchlist();
}

export async function updateWatchlistItem(
  id: string,
  data: {
    ticker?: string;
    companyName?: string;
    interestReason?: string | null;
    riskNotes?: string | null;
    tag?: string;
  }
) {
  const existing = await prisma.watchlistItem.findUnique({ where: { id } });
  if (!existing) {
    throw new Error("종목을 찾을 수 없습니다.");
  }

  const nextTicker = data.ticker?.trim().toUpperCase() ?? existing.ticker;
  const payload = {
    companyName: data.companyName?.trim() ?? existing.companyName,
    tag: data.tag ?? existing.tag,
    interestReason:
      data.interestReason !== undefined
        ? data.interestReason?.trim() || null
        : existing.interestReason,
    riskNotes:
      data.riskNotes !== undefined ? data.riskNotes?.trim() || null : existing.riskNotes,
  };

  if (nextTicker !== existing.ticker) {
    const conflict = await prisma.watchlistItem.findUnique({
      where: {
        profileId_ticker: { profileId: existing.profileId, ticker: nextTicker },
      },
    });
    if (conflict && conflict.id !== id) {
      throw new Error("이미 같은 티커가 있습니다.");
    }
    await prisma.watchlistItem.update({
      where: { id },
      data: { ...payload, ticker: nextTicker, logoUrl: null },
    });
  } else {
    await prisma.watchlistItem.update({ where: { id }, data: payload });
  }

  revalidateWatchlist();
}

export async function deleteWatchlistItem(id: string) {
  await prisma.watchlistItem.update({ where: { id }, data: { removedAt: new Date() } });
  revalidateWatchlist();
}
