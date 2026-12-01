import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchPostRowForTradeChatById } from "@/lib/posts/fetch-post-row-for-trade-chat";
import { loadPostRowForDetail } from "@/lib/posts/map-post-detail-row";
import {
  PostDetailSharedNotFound,
  POST_DETAIL_PROMOTION_LIVE_TAG,
  PostDetailSharedReadError,
  TRADE_POST_DETAIL_ALL_TAG,
  readPostDetailShared,
  tradePostDetailCacheTag,
  tradeSellerPublicCacheTag,
} from "@/lib/posts/post-detail-shared-cache.server";
import { POSTS_TABLE_READ, POSTS_TABLE_WRITE } from "@/lib/posts/posts-db-tables";
import { queryPromotionLiveForTarget } from "@/lib/promotion/promotion-live-target";
import { resolveServiceSupabaseForApi } from "@/lib/supabase/resolve-service-supabase-for-api";
import {
  MEMBER_IDENTITY_PROFILE_SELECT,
  memberDisplayLabelFromRow,
  type MemberIdentityProfileFields,
} from "@/lib/users/public-member-identity";

/**
 * 거래 글 상세 공유 캐시 읽기 — 설계 2026-12-01 §4 1단계 (`post-detail-shared-cache.server.ts`).
 * 반환: 값 · `null`(없음) · `undefined`(공유 캐시 실패 → 호출부가 지금처럼 직접 읽기).
 */

function serviceOrThrow(): SupabaseClient {
  const sb = resolveServiceSupabaseForApi();
  if (!sb) throw new PostDetailSharedReadError("no_service_client");
  return sb as SupabaseClient;
}

function key(id: string): string {
  return id.trim().toLowerCase();
}

/**
 * 글 행(구매자 id 포함 원본) + 숨김 글이면 `moderation_state`.
 * 구매자 id 가리기·보기 자격은 호출부(`loadPostDetailShared`)가 캐시 뒤에서 매번 한다.
 */
export async function readTradePostDetailRowShared(
  postId: string
): Promise<Record<string, unknown> | null | undefined> {
  const id = postId.trim();
  if (!id || !resolveServiceSupabaseForApi()) return undefined;
  return readPostDetailShared(
    ["trade-post-detail-row:v1", key(id)],
    [tradePostDetailCacheTag(id), TRADE_POST_DETAIL_ALL_TAG],
    async () => {
      const sb = serviceOrThrow();
      const row =
        (await loadPostRowForDetail(sb, POSTS_TABLE_READ, id)) ??
        (POSTS_TABLE_READ !== "posts" ? await loadPostRowForDetail(sb, "posts", id) : null) ??
        (await fetchPostRowForTradeChatById(sb, id));
      if (!row) throw new PostDetailSharedNotFound();
      return withModerationState(sb, row);
    }
  );
}

/** D-2: 숨김 글은 관리자 조치인지 알아야 한다 — 읽기 표에 없는 열이라 원본 표에서 1열 (실패는 캐시 안 함) */
async function withModerationState(
  sb: SupabaseClient,
  row: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (String(row.status ?? "").trim().toLowerCase() !== "hidden") return row;
  if (typeof row.moderation_state === "string") return row;
  const { data, error } = await sb
    .from(POSTS_TABLE_WRITE)
    .select("moderation_state")
    .eq("id", String(row.id ?? ""))
    .maybeSingle();
  if (error) throw new PostDetailSharedReadError(error.message || "moderation_state_read_failed");
  const m = (data as { moderation_state?: unknown } | null)?.moderation_state;
  return typeof m === "string" ? { ...row, moderation_state: m } : row;
}

/** 작성자 표시 이름(닉네임만) — `enrichPostsAuthorNicknamesFromProfiles` 와 같은 규칙 */
export async function readTradeAuthorLabelShared(authorId: string): Promise<string | null | undefined> {
  const id = authorId.trim();
  if (!id || !resolveServiceSupabaseForApi()) return undefined;
  return readPostDetailShared(
    ["trade-author-label:v1", key(id)],
    [tradeSellerPublicCacheTag(id), TRADE_POST_DETAIL_ALL_TAG],
    async () => {
      const { data, error } = await serviceOrThrow()
        .from("profiles")
        .select(MEMBER_IDENTITY_PROFILE_SELECT)
        .eq("id", id)
        .maybeSingle();
      if (error) throw new PostDetailSharedReadError(error.message || "author_label_read_failed");
      if (!data || typeof data !== "object") throw new PostDetailSharedNotFound();
      const label = memberDisplayLabelFromRow(data as MemberIdentityProfileFields, { userId: id });
      if (!label) throw new PostDetailSharedNotFound();
      return label;
    }
  );
}

/** 판매자 공개 정보 — 호출부의 기존 함수를 그대로 캐시(없음은 캐시 안 함) */
export async function readTradeSellerPublicShared<T>(
  sellerId: string,
  load: (sb: SupabaseClient) => Promise<T | null>
): Promise<T | null | undefined> {
  const id = sellerId.trim();
  if (!id || !resolveServiceSupabaseForApi()) return undefined;
  return readPostDetailShared(
    ["trade-seller-public:v1", key(id)],
    [tradeSellerPublicCacheTag(id), TRADE_POST_DETAIL_ALL_TAG],
    async () => {
      const v = await load(serviceOrThrow());
      if (v == null) throw new PostDetailSharedNotFound();
      return v;
    }
  );
}

/** 지금 광고 중인지 — 시간으로 끝나는 광고는 60초 자연 만료로 반영 */
export async function readTradePromotionLiveShared(postId: string): Promise<boolean | undefined> {
  const id = postId.trim();
  if (!id || !resolveServiceSupabaseForApi()) return undefined;
  const v = await readPostDetailShared(
    ["trade-promotion-live:v1", key(id)],
    [tradePostDetailCacheTag(id), TRADE_POST_DETAIL_ALL_TAG, POST_DETAIL_PROMOTION_LIVE_TAG],
    async () => queryPromotionLiveForTarget(serviceOrThrow(), { targetType: "product", targetId: id })
  );
  return v === null ? undefined : v;
}
