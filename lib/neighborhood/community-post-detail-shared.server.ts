import type { SupabaseClient } from "@supabase/supabase-js";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { COMMUNITY_FEED_PAGE_SHARED_TAG } from "@/lib/neighborhood/community-feed-page-shared.server";
import { COMMUNITY_POST_FEED_STATUS_ACTIVE } from "@/lib/neighborhood/community-post-contract";
import {
  COMMUNITY_POST_DETAIL_ALL_TAG,
  POST_DETAIL_PROMOTION_LIVE_TAG,
  PostDetailSharedReadError,
  communityPostDetailCacheTag,
  readPostDetailShared,
} from "@/lib/posts/post-detail-shared-cache.server";
import { queryPromotionLiveForTarget } from "@/lib/promotion/promotion-live-target";
import { communityPostPublicRegionLabel, communityPostRegionLguIdOf } from "@/lib/community/community-post-public-region";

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
    /** v2: 조회·공감 = 앱 표시값(display_*) · 저장 수 (info-share-read-audit-2026-12-05) */
    ["community-post-detail-row:v2", id.toLowerCase()],
    [communityPostDetailCacheTag(id), COMMUNITY_POST_DETAIL_ALL_TAG],
    load
  );
}

/** 지금 광고 중인지 — 시간으로 끝나는 광고는 60초 자연 만료로 반영 */
export async function readCommunityPromotionLiveShared(
  postId: string,
  opts?: {
    /**
     * 캐시에 없을 때만 기다리는 조건 — false 면 DB 를 부르지 않고 `undefined`(캐시에 남기지 않음).
     * 상세 페이지가 글 조회와 동시에 부르되 없는 글에는 광고 조회를 보내지 않으려고 쓴다.
     */
    onlyIf?: Promise<boolean>;
  }
): Promise<boolean | undefined> {
  const id = postId.trim();
  if (!id || !tryCreateSupabaseServiceClient()) return undefined;
  const v = await readPostDetailShared(
    ["community-promotion-live:v1", id.toLowerCase()],
    [communityPostDetailCacheTag(id), COMMUNITY_POST_DETAIL_ALL_TAG, POST_DETAIL_PROMOTION_LIVE_TAG],
    async () => {
      if (opts?.onlyIf && !(await opts.onlyIf)) throw new PostDetailSharedReadError("condition_false");
      const sb = tryCreateSupabaseServiceClient();
      if (!sb) throw new PostDetailSharedReadError("no_service_client");
      return queryPromotionLiveForTarget(sb, { targetType: "community_post", targetId: id });
    }
  );
  return v === null ? undefined : v;
}

/** 같은 주제 인기글 (레거시 「근처 동네생활 인기글」 · docs/audit/info-share-read-audit-2026-12-05 §6 ⑨) */
export const COMMUNITY_TOPIC_POPULAR_LIMIT = 5;

export type CommunityTopicPopularRow = {
  id: string;
  user_id: string;
  title: string;
  summary: string;
  images: string[];
  region_label: string;
  is_question: boolean;
  view_count: number;
  like_count: number;
  comment_count: number;
  published_at: string;
};

/**
 * 주제별 인기글(앱 표시 조회수 순) — 보는 사람과 상관없어 공유 캐시 (새 글·숨김 때 피드 태그로 같이 지워짐, 60초 자연 만료).
 * 지금 글·차단 작성자는 호출부가 뺀다(그래서 1개 더 읽음). 실패면 빈 목록 — 상세 본문을 막지 않는다.
 */
export async function loadCommunityTopicPopularRows(
  sb: SupabaseClient,
  topicSlug: string
): Promise<CommunityTopicPopularRow[]> {
  const slug = topicSlug.trim();
  if (!slug) return [];
  const load = async (): Promise<CommunityTopicPopularRow[]> => {
    const { data, error } = await sb
      .from("community_posts")
      .select(
        "id, user_id, title, summary, images, region_label, region_lgu_id, is_question, view_count:display_view_count, like_count:display_like_count, comment_count, published_at, created_at"
      )
      .eq("status", COMMUNITY_POST_FEED_STATUS_ACTIVE)
      .eq("topic_slug", slug)
      .order("display_view_count", { ascending: false })
      .order("published_at", { ascending: false })
      .limit(COMMUNITY_TOPIC_POPULAR_LIMIT + 1);
    if (error) throw new PostDetailSharedReadError(String(error.message ?? "community_topic_popular_read_failed"));
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id ?? ""),
      title: String(r.title ?? ""),
      summary: String(r.summary ?? ""),
      images: Array.isArray(r.images) ? (r.images as unknown[]).filter((x): x is string => typeof x === "string") : [],
      /** 공개 지역(시) — 주소 단일 정의 2단계: 글 시 코드 → 공개 단계, 없으면 저장 글자 정리 */
      region_label: communityPostPublicRegionLabel({
        regionLguId: communityPostRegionLguIdOf(r),
        regionLabel: String(r.region_label ?? ""),
      }),
      is_question: Boolean(r.is_question),
      view_count: Number(r.view_count ?? 0),
      like_count: Number(r.like_count ?? 0),
      comment_count: Number(r.comment_count ?? 0),
      published_at: String(r.published_at ?? r.created_at ?? ""),
    }));
  };
  const shared = await readPostDetailShared(
    ["community-topic-popular:v2", slug.toLowerCase()],
    [COMMUNITY_FEED_PAGE_SHARED_TAG, COMMUNITY_POST_DETAIL_ALL_TAG],
    load
  );
  if (shared) return shared;
  try {
    return await load();
  } catch {
    return [];
  }
}
