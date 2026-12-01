import { revalidateTag, unstable_cache } from "next/cache";

/**
 * 동네 피드 글 목록 공유 캐시 — 공개 콘텐츠 공유 캐시 2단계 (2026-12-01 · Owner 「계획된 다음 진행」).
 * 설계: docs/audit/supabase-request-surge-2026-11-18/shared-public-content-cache-design-2026-12-01.md §4 2단계.
 *
 * - 캐시하는 것: 메인 글 목록 조회 결과(공개 글 행)만. 동네·주제·정렬·쪽(커서)이 같으면 누가 보든 같다.
 * - 캐시 안 씀: 작성자별 목록·관심이웃만·검색어·태그·글 id 지정(보는 사람·입력마다 다름).
 * - 매번: 작성자 이름(계약 `dibay-cache-cookie-storage-ssot-hard-lock.md` — 이름은 오래 남는 캐시 금지)·차단·숨긴 글·내 반응·공지 상단.
 * - 지우기: 라운지 글을 만들거나 바꾸는 모든 지점(`post-detail-shared-cache-writers.test.ts` 가 검사). 20초 자연 만료.
 * - 읽기 오류는 캐시하지 않는다(호출부가 지금처럼 직접 읽는다).
 */
export const COMMUNITY_FEED_PAGE_SHARED_REVALIDATE_SEC = 20;
export const COMMUNITY_FEED_PAGE_SHARED_TAG = "community-feed-page:all";

export class CommunityFeedPageSharedReadError extends Error {}

/** 반환: 값 · `undefined`(공유 캐시 실패 → 호출부가 직접) */
export async function readCommunityFeedPageShared<T>(
  keyParts: string[],
  load: () => Promise<T>
): Promise<T | undefined> {
  try {
    return await unstable_cache(load, ["community-feed-page:v1", ...keyParts], {
      revalidate: COMMUNITY_FEED_PAGE_SHARED_REVALIDATE_SEC,
      tags: [COMMUNITY_FEED_PAGE_SHARED_TAG],
    })();
  } catch {
    return undefined;
  }
}

/** 라운지 글을 만들거나 바꾼 뒤 — 다음 요청부터 새 목록. 글 쓰기는 드물어 전체를 지운다 */
export function invalidateCommunityFeedPageSharedCache(): void {
  try {
    revalidateTag(COMMUNITY_FEED_PAGE_SHARED_TAG, { expire: 0 });
  } catch {
    /* 요청 밖 — 20초 자연 만료 */
  }
}
