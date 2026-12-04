import { revalidateTag, unstable_cache } from "next/cache";
import { COMMUNITY_FEED_PAGE_SHARED_TAG } from "@/lib/neighborhood/community-feed-page-shared.server";
import { memberIdentitySharedTag } from "@/lib/users/public-member-identity-shared-cache.server";

/**
 * 글 상세 공유 캐시 — 거래 글 `/post/[id]` · 라운지 글 `/philife/[postId]` (2026-12-01 · Owner 「1단계 구현 승인」).
 * 설계: docs/audit/supabase-request-surge-2026-11-18/shared-public-content-cache-design-2026-12-01.md §4 1단계.
 *
 * 보는 사람마다 같은 글 행·판매자 공개 정보·광고 여부를 다시 읽던 것을 서버 인스턴스끼리 나눠 쓴다
 * (Next Data Cache · `admin-setting-shared-cache.server.ts` 와 같은 방식) → 호출이 회원 수가 아니라 글 수를 따른다.
 *
 * - 캐시에는 **보는 사람과 상관없는 값만** 넣는다. 보기 자격(숨김·작성자)·차단·구매자 전용 필드 가리기·내 반응은
 *   캐시 뒤에서 매번 한다.
 * - 쓰기: 글을 바꾸는 모든 지점이 성공 뒤 `invalidate*` 를 부른다(지점 목록은 `post-detail-shared-cache-writers.test.ts` 가 소스로 검사).
 * - 안전망: 60초 자연 만료(쓰기 지점 밖 변경 — 시간으로 끝나는 광고 등).
 * - 읽기 실패·없는 글은 캐시하지 않는다 — 호출부가 지금처럼 직접 읽는다.
 */
export const POST_DETAIL_SHARED_REVALIDATE_SEC = 60;

/** 데이터 초기화 등 전체 비우기용 */
export const TRADE_POST_DETAIL_ALL_TAG = "trade-post-detail:all";
export const COMMUNITY_POST_DETAIL_ALL_TAG = "community-post-detail:all";

export function tradePostDetailCacheTag(postId: string): string {
  return `trade-post-detail:${postId.trim().toLowerCase()}`;
}

export function tradeSellerPublicCacheTag(userId: string): string {
  return `trade-seller-public:${userId.trim().toLowerCase()}`;
}

export function communityPostDetailCacheTag(postId: string): string {
  return `community-post-detail:${postId.trim().toLowerCase()}`;
}

/** 캐시 안 함 — 없는 글(호출부는 null 로 답한다) */
export class PostDetailSharedNotFound extends Error {
  constructor() {
    super("post_detail_shared_not_found");
  }
}

/** 캐시 안 함 — DB 오류(호출부는 지금처럼 직접 읽는다) */
export class PostDetailSharedReadError extends Error {}

/**
 * 공유 캐시 1개 읽기.
 * - 값 → 그대로
 * - `PostDetailSharedNotFound` → `null`
 * - 그 밖의 실패(DB 오류·요청 밖·시험) → `undefined` (호출부가 직접 읽기)
 */
export async function readPostDetailShared<T>(
  keyParts: string[],
  tags: string[],
  load: () => Promise<T>
): Promise<T | null | undefined> {
  try {
    return await unstable_cache(load, keyParts, {
      revalidate: POST_DETAIL_SHARED_REVALIDATE_SEC,
      tags,
    })();
  } catch (e) {
    if (e instanceof PostDetailSharedNotFound) return null;
    return undefined;
  }
}

function expireTags(tags: string[]): void {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch {
      /* 요청 밖(스크립트·시험) — 60초 자연 만료 */
    }
  }
}

function cleanIds(ids: Iterable<string | null | undefined>): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const s = typeof id === "string" ? id.trim() : "";
    if (s) out.add(s);
  }
  return [...out];
}

/** 거래 글을 바꾼 뒤(수정·상태·삭제·숨김·관리자 조치·광고) — 다음 요청부터 새 값 */
export function invalidateTradePostDetailSharedCache(postIds: Iterable<string | null | undefined>): void {
  expireTags(cleanIds(postIds).map(tradePostDetailCacheTag));
}

/**
 * 판매자 닉네임·사진·신뢰 점수를 바꾼 뒤.
 * 2026-12-05: 회원 공개 신원 공유 칸(`member-identity:<id>`, `public-member-identity-shared-cache.server.ts`)도 함께 지운다 —
 * 이름·사진·아이디를 바꾸는 저장 지점은 모두 이 함수를 부른다(본인 프로필·아이디 확정·관리자 수정·탈퇴·영구 삭제).
 */
export function invalidateTradeSellerPublicSharedCache(userIds: Iterable<string | null | undefined>): void {
  const ids = cleanIds(userIds);
  expireTags([...ids.map(tradeSellerPublicCacheTag), ...ids.map(memberIdentitySharedTag)]);
}

/** 라운지 글을 바꾼 뒤(수정·삭제·숨김·고정·관리자 조치·광고) */
export function invalidateCommunityPostDetailSharedCache(postIds: Iterable<string | null | undefined>): void {
  const ids = cleanIds(postIds);
  /** 동네 피드 글 목록(2단계)도 같은 글 행을 보여 준다 — 함께 지운다 */
  expireTags([...ids.map(communityPostDetailCacheTag), ...(ids.length > 0 ? [COMMUNITY_FEED_PAGE_SHARED_TAG] : [])]);
}

/** 데이터 초기화처럼 글을 한꺼번에 지울 때 */
export function invalidateAllPostDetailSharedCaches(): void {
  expireTags([TRADE_POST_DETAIL_ALL_TAG, COMMUNITY_POST_DETAIL_ALL_TAG, COMMUNITY_FEED_PAGE_SHARED_TAG]);
}

/** 주제·섹션 이름처럼 라운지 글 여러 개에 한꺼번에 닿는 관리자 변경 */
export function invalidateAllCommunityPostDetailSharedCache(): void {
  expireTags([COMMUNITY_POST_DETAIL_ALL_TAG, COMMUNITY_FEED_PAGE_SHARED_TAG]);
}

/** 광고 여부 캐시 전체 — 광고 주문이 바뀌는 곳(구매·승인·중지·종료·삭제)이 부른다. 주문 쓰기는 드물어 전체를 지운다 */
export const POST_DETAIL_PROMOTION_LIVE_TAG = "post-detail-promotion-live:all";

export function invalidatePromotionLiveSharedCache(): void {
  expireTags([POST_DETAIL_PROMOTION_LIVE_TAG]);
}
