import { revalidateTag, unstable_cache } from "next/cache";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { listEligibleFeedAdCampaigns } from "@/lib/ads/feed-ad-campaigns-db";
import type { FeedAdCampaignView, FeedAdDomain } from "@/lib/ads/feed-ad-placement";

/**
 * 광고 감사 2026-12-01 피드 배너 — 공개 피드 배너 풀(`/api/feed-ads/active`)의 서버 공유 캐시.
 *
 * - 예전: 요청마다 운영 DB 를 6번 안팎 읽고, 열린 앱은 광고 끝 시각(최대 6시간)까지 다시 받지 않아 어드민에서 정지·삭제한 배너가 남았다.
 * - 지금: 도메인별 노출 후보(시작 전 포함)를 공유 캐시에 두고, 어드민·회원 쓰기 경로가 `invalidateFeedAdPublicPool()` 로 즉시 만료한다.
 *   만료를 부르지 않는 경로(시간 경과·DB 함수 직접 변경)는 자연 만료 60초가 상한이다(허브 재진입 60초 규칙 D1 §4 와 같은 값).
 * - 시작·끝 판정은 요청 때(`isFeedAdCampaignEligibleNow`) — 캐시가 살아 있어도 끝난 광고는 나가지 않는다.
 */
export const FEED_AD_PUBLIC_POOL_CACHE_TAG = "feed-ads:public-pool";
const FEED_AD_PUBLIC_POOL_REVALIDATE_SECONDS = 60;

const loadFeedAdPublicPoolCachedInternal = unstable_cache(
  async (domain: FeedAdDomain): Promise<FeedAdCampaignView[]> => {
    const sb = tryCreateSupabaseServiceClient();
    if (!sb) throw new Error("feed_ad_public_pool_no_service_client");
    return listEligibleFeedAdCampaigns(sb, domain, { includeUpcoming: true, throwOnError: true });
  },
  ["feed-ads:public-pool:v1"],
  { revalidate: FEED_AD_PUBLIC_POOL_REVALIDATE_SECONDS, tags: [FEED_AD_PUBLIC_POOL_CACHE_TAG] }
);

/** 다음 시작 시각 — 아직 시작 전인 후보 중 가장 이른 것(없으면 null) */
export function feedAdPoolNextStartAt(campaigns: ReadonlyArray<Pick<FeedAdCampaignView, "startAt">>, nowMs: number): string | null {
  let min = Number.POSITIVE_INFINITY;
  for (const c of campaigns) {
    const t = c.startAt ? Date.parse(c.startAt) : NaN;
    if (Number.isFinite(t) && t > nowMs && t < min) min = t;
  }
  return Number.isFinite(min) ? new Date(min).toISOString() : null;
}

/** 공개 풀 — 공유 캐시에서 읽는다. 읽기 실패는 캐시하지 않고 호출한 쪽으로 던진다 */
export async function loadFeedAdPublicPool(
  domain: FeedAdDomain,
  nowMs: number = Date.now()
): Promise<{ all: FeedAdCampaignView[]; nextStartAt: string | null }> {
  const all = await loadFeedAdPublicPoolCachedInternal(domain);
  return { all, nextStartAt: feedAdPoolNextStartAt(all, nowMs) };
}

/** 피드 배너 캠페인·소재·이벤트 연결이 바뀐 뒤 부른다 — 다음 공개 요청부터 새 목록. 요청 밖에서 불려도 저장을 막지 않는다 */
export function invalidateFeedAdPublicPool(): void {
  try {
    revalidateTag(FEED_AD_PUBLIC_POOL_CACHE_TAG, { expire: 0 });
  } catch (e) {
    console.warn("[feed-ads] public pool invalidate skipped:", e instanceof Error ? e.message : e);
  }
}
