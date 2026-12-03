/**
 * Philife `/philife` RSC — 클라 `GET /api/.../neighborhood-feed?globalFeed=1` 첫 청크와
 * `listQueryKey`·`listNeighborhoodFeed` 를 공유해( runSingleFlight ) 이중 히트를 줄인다.
 */
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { getPhilifeShowNeighborOnlyFilterServer } from "@/lib/community-feed/philife-neighborhood-section";
import {
  buildPhilifeFeedChipsFromTopics,
  buildPhilifeWriteTopicOptionsFromTopics,
  isPhilifeFeedCategorySlugAllowedByTopics,
  loadPhilifeDefaultSectionTopics,
} from "@/lib/neighborhood/philife-neighborhood-topics";
import { listNeighborhoodFeed } from "@/lib/neighborhood/queries";
import type { NeighborhoodFeedPostDTO } from "@/lib/neighborhood/types";
import { normalizeFeedSort } from "@/lib/community-feed/constants";
import { communityNavToFeedQuery, defaultCommunityNavSelection } from "@/lib/community/community-nav";
import { NEIGHBORHOOD_FEED_PAGE_SIZE } from "@/lib/philife/neighborhood-feed-client-url";
import type { PhilifeNeighborhoodTopicOptionsJson } from "@/lib/philife/neighborhood-topic-options-contract";
import { encodeCommunityFeedCursor } from "@/lib/community/community-publication-time";

export type PhilifeGlobalFeedInitialRsc = {
  /** `philifeFeedViewerSig` 와 일치할 때만 클라이언트가 시드 적용(로그인/비로그인) */
  viewerKey: string;
  /** 시드 생성에 사용한 주제·정렬(클라가 현재 URL과 일치할 때만 재사용) */
  seededCategory: string;
  seededSort: "latest" | "popular" | "recommended";
  posts: NeighborhoodFeedPostDTO[];
  hasMore: boolean;
  nextOffset: number | null;
  /** latest keyset — continue scroll */
  nextCursorToken?: string | null;
  pagingOffsetAdvance: number;
  /**
   * 피드 목록과 동일 RSC 경로에서 주제 옵션을 채움 — 클라 마운트 전 2단 탭 공백 방지.
   * (`/api/philife/neighborhood-topic-options` 와 동일 페이로드 형태)
   */
  topicOptionsSeed?: PhilifeNeighborhoodTopicOptionsJson;
};

/**
 * `globalFeed=1`, offset 0, 관심이웃 off — URL `category`·`sort` 가 있으면 동일 조건으로 시드(없으면 전체·최신 = 클라이언트 기본).
 */
export async function resolvePhilifeGlobalFeedInitialForRsc(
  viewerUserId: string | null,
  input?: { category?: string; sort?: string }
): Promise<PhilifeGlobalFeedInitialRsc> {
  const category = input?.category?.trim().toLowerCase() ?? "";
  const sortRaw = input?.sort?.trim() ?? "";
  const feedSort: "latest" | "popular" | "recommended" = (() => {
    if (!category) {
      /** 기본 = 클라이언트 기본 탭(전체·최신)과 같은 함수 — 다르면 `CommunityFeed` 의 `seededSort === feedSort` 가 실패해 시드가 버려진다 */
      if (!sortRaw) return communityNavToFeedQuery(defaultCommunityNavSelection()).feedSort;
      return normalizeFeedSort(sortRaw);
    }
    if ((category === "recommend" || category === "recommended") && !sortRaw) return "recommended";
    return normalizeFeedSort(sortRaw || undefined);
  })();
  const vId = (viewerUserId && viewerUserId.trim()) || null;
  /** `app/api/.../neighborhood-feed` 의 `listQueryKey`·클라 `philifeFeedViewerSig` 는 null→anon / _anon이 다르므로 분리 */
  const listKeyViewerSegment = vId ?? "anon";
  const viewerKey = vId || "_anon";
  const offset = 0;
  const limit = NEIGHBORHOOD_FEED_PAGE_SIZE;
  const listQueryKey = [
    "community:neighborhood-feed:list",
    "rsc-seed",
    listKeyViewerSegment,
    "global",
    "all",
    category || "all",
    "all",
    "all-users",
    String(offset),
    String(limit),
    String(feedSort),
  ].join(":");

  const { listResult, topicOptionsSeed } = await runSingleFlight(listQueryKey, async () => {
    const topics = await loadPhilifeDefaultSectionTopics();
    if (category && !isPhilifeFeedCategorySlugAllowedByTopics(topics, category)) {
      throw new Error("invalid_category");
    }
    // 관심이웃 띠 설정은 글 목록과 무관 — 목록 조회와 함께 시작 (최종 점검 2026-12-03 · 순서 대기 제거)
    const showNeighborOnlyFilterP = getPhilifeShowNeighborOnlyFilterServer();
    const listResultP = listNeighborhoodFeed({
      allLocations: true,
      ...(category ? { category } : {}),
      offset,
      limit,
      viewerUserId: vId,
      neighborOnly: false,
      feedSort,
      topics,
    });
    const [showNeighborOnlyFilter, listResult] = await Promise.all([showNeighborOnlyFilterP, listResultP]);
    const feedChips = topics.length > 0 ? buildPhilifeFeedChipsFromTopics(topics) : [];
    const writeTopics = topics.length > 0 ? buildPhilifeWriteTopicOptionsFromTopics(topics) : [];
    const topicOptionsSeed: PhilifeNeighborhoodTopicOptionsJson = {
      ok: true,
      feedChips,
      writeTopics,
      showNeighborOnlyFilter,
      source: "rsc_seed",
    };
    return { listResult, topicOptionsSeed };
  });
  const { posts, hasMore, pagingOffsetAdvance, nextCursor } = listResult;
  return {
    viewerKey,
    seededCategory: category,
    seededSort: feedSort,
    posts,
    hasMore,
    nextOffset: hasMore ? offset + pagingOffsetAdvance : null,
    nextCursorToken: nextCursor ? encodeCommunityFeedCursor(nextCursor) : null,
    pagingOffsetAdvance,
    topicOptionsSeed,
  };
}
