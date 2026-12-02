/**
 * 정보 공유 대시보드 「지금 앱에 떠 있는 것」 모델 (5단계 S14) — 줄 id·이동 주소·개수 세기. Client-safe 순수 정의만.
 * 읽기는 `load-community-live-surfaces.ts`(서버).
 */
import type { AdsConsoleKindGroup } from "@/lib/admin/ads-console/types";

export type CommunityLiveSurfaceId = "notices" | "pinned" | "promotion" | "feed_banner" | "popup" | "ptr" | "event_banner";

export type CommunityLiveSurfaceRow = {
  id: CommunityLiveSurfaceId;
  /** null = 읽지 못함 (「확인 불가」) */
  count: number | null;
  href: string;
};

export const COMMUNITY_LIVE_NOTICES_HREF = "/admin/community/notices?tab=live";
export const COMMUNITY_LIVE_PLACEMENTS_HREF = "/admin/community/ads/placements";

export const COMMUNITY_LIVE_AD_GROUPS: ReadonlyArray<{ id: CommunityLiveSurfaceId; group: AdsConsoleKindGroup; href: string }> = [
  { id: "promotion", group: "promotion", href: "/admin/community/ads?group=promotion&status=live" },
  { id: "feed_banner", group: "feed_banner", href: COMMUNITY_LIVE_PLACEMENTS_HREF },
  { id: "popup", group: "popup", href: COMMUNITY_LIVE_PLACEMENTS_HREF },
  { id: "ptr", group: "ptr", href: COMMUNITY_LIVE_PLACEMENTS_HREF },
  { id: "event_banner", group: "event_banner", href: COMMUNITY_LIVE_PLACEMENTS_HREF },
];

/** 광고 행 → 묶음별 노출 중 개수 (순수 · 시험용) */
export function countCommunityLiveAdGroups(
  rows: ReadonlyArray<{ group: AdsConsoleKindGroup }>
): Record<AdsConsoleKindGroup, number> {
  const out = {} as Record<AdsConsoleKindGroup, number>;
  for (const r of rows) out[r.group] = (out[r.group] ?? 0) + 1;
  return out;
}
