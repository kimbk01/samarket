import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  COMMUNITY_POST_DETAIL_ALL_TAG,
  POST_DETAIL_PROMOTION_LIVE_TAG,
  PostDetailSharedReadError,
  communityPostDetailCacheTag,
  readPostDetailShared,
} from "@/lib/posts/post-detail-shared-cache.server";
import { queryPromotionLiveForTarget } from "@/lib/promotion/promotion-live-target";

/**
 * 라운지 글 상세 공유 캐시 읽기 — 설계 2026-12-01 §4 1단계 (`post-detail-shared-cache.server.ts`).
 * 반환: 값 · `null`(없음) · `undefined`(공유 캐시 실패 → 호출부가 지금처럼 직접 읽기).
 */

export type CommunityPostDetailSharedRow = {
  row: Record<string, unknown>;
  detailExtrasInRow: boolean;
};

/** 글 행 — 상태 조건 없이(보는 사람 조건은 호출부가 캐시 뒤에서) */
export async function readCommunityPostDetailRowShared(
  postId: string,
  load: () => Promise<CommunityPostDetailSharedRow>
): Promise<CommunityPostDetailSharedRow | null | undefined> {
  const id = postId.trim();
  if (!id) return undefined;
  return readPostDetailShared(
    ["community-post-detail-row:v1", id.toLowerCase()],
    [communityPostDetailCacheTag(id), COMMUNITY_POST_DETAIL_ALL_TAG],
    load
  );
}

/** 지금 광고 중인지 — 시간으로 끝나는 광고는 60초 자연 만료로 반영 */
export async function readCommunityPromotionLiveShared(postId: string): Promise<boolean | undefined> {
  const id = postId.trim();
  if (!id || !tryCreateSupabaseServiceClient()) return undefined;
  const v = await readPostDetailShared(
    ["community-promotion-live:v1", id.toLowerCase()],
    [communityPostDetailCacheTag(id), COMMUNITY_POST_DETAIL_ALL_TAG, POST_DETAIL_PROMOTION_LIVE_TAG],
    async () => {
      const sb = tryCreateSupabaseServiceClient();
      if (!sb) throw new PostDetailSharedReadError("no_service_client");
      return queryPromotionLiveForTarget(sb, { targetType: "community_post", targetId: id });
    }
  );
  return v === null ? undefined : v;
}
