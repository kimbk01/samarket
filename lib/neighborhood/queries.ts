import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { loadCommunityFeedTopCandidatesShared } from "@/lib/community-feed/community-feed-top-candidates-cache.server";
import { fetchNicknamesForUserIds, fetchAuthorPublicProfilesForUserIds } from "@/lib/chats/resolve-author-nickname";
import { resolveRequestAppLanguageOr } from "@/lib/i18n/request-app-language";
import type { AppLanguageCode } from "@/lib/i18n/config";
import { isCommunityPostPubliclyVisible } from "@/lib/community-engine/visibility";
import { listCommunityPostComments } from "@/lib/community-feed/queries";
import { flatCommentsToNeighborhoodTree } from "@/lib/neighborhood/comment-tree";
import { isMissingDbColumnError } from "@/lib/community-feed/supabase-column-error";
import type { CommunityFeedSortMode } from "@/lib/community-feed/constants";
import type { CommunityTopicDTO } from "@/lib/community-feed/types";
import { rankByRecommended } from "@/lib/community-feed/feed-ranking";
import { extractHashtagPreview, normalizeCommunityFeedListSkin } from "@/lib/community-feed/topic-feed-skin";
import { communityPostPublicRegionLabel, communityPostRegionLguIdOf } from "@/lib/community/community-post-public-region";
import { loadLocationCitiesByIdsShared } from "@/lib/neighborhood/location-cities-shared.server";
import {
  buildPhilifeTopicColorLookup,
  buildPhilifeTopicFeedListSkinLookup,
  buildPhilifeTopicNameEnLookup,
  buildPhilifeTopicNameLookup,
  labelForNeighborhoodPostCategory,
  labelForNeighborhoodPostCategoryEn,
  loadPhilifeDefaultSectionTopics,
  neighborhoodPostTopicUiSlug,
} from "@/lib/neighborhood/philife-neighborhood-topics";
import { fetchCommunityPostViewerState, fetchCommunityPostViewerStatesBatch } from "@/lib/community/post-engagement/viewer-state";
import { resolveCommunityAuthorForFeedRow } from "@/lib/community/resolve-community-author";
import {
  isSameCommunityImportPrincipal,
  loadCommunityImportPrincipalUserId,
} from "@/lib/community/community-import-principal";
import { loadPostAttributionAndBlocks, POST_DETAIL_EXTRAS_SELECT_TAIL, postExtrasFromCommunityPostRow } from "@/lib/community/public-source-attribution";
import {
  communityFeedKeysetOrFilter,
  communityPostPublicPublishedAt,
} from "@/lib/community/community-publication-time";
import type {
  NeighborhoodCommentNode,
  NeighborhoodFeedPostDTO,
} from "@/lib/neighborhood/types";
import {
  fetchBlockedAuthorIdsForViewer,
  rememberBlockedAuthorIdsForViewer,
  fetchNeighborFollowTargetIds,
} from "@/lib/neighborhood/social-filter";
import { COMMUNITY_POST_FEED_STATUS_ACTIVE } from "@/lib/neighborhood/community-post-contract";
import { loadPhilifeHiddenTopicSlugsShared } from "@/lib/neighborhood/philife-feed-shared-config-cache.server";
import {
  buildHiddenTopicSlugSet,
  buildVisibleTopicSlugSet,
  isFeedRowInHiddenTopic,
  isFeedRowOutsideVisibleTopics,
} from "@/lib/neighborhood/feed-hidden-topic-filter";
import {
  COMMUNITY_TOPIC_POPULAR_LIMIT,
  loadCommunityTopicPopularRows,
  readCommunityPostDetailRowShared,
  type CommunityTopicPopularRow,
} from "@/lib/neighborhood/community-post-detail-shared.server";
import { listCommunityKeywordAlerts } from "@/lib/community/keyword-alerts/keyword-alerts.server";
import { WITHDRAWN_MEMBER_NICKNAME } from "@/lib/admin/admin-user-deletion";
import {
  CommunityFeedPageSharedReadError,
  readCommunityFeedPageShared,
} from "@/lib/neighborhood/community-feed-page-shared.server";
import { PostDetailSharedNotFound, PostDetailSharedReadError } from "@/lib/posts/post-detail-shared-cache.server";
import { resolvePopularPagingOffsetAdvance } from "@/lib/neighborhood/popular-paging-offset";
import { resolveNeighborhoodListSort } from "@/lib/neighborhood/philife-neighborhood-feed-sort";
import { loadFeedViewerExclusions } from "@/lib/neighborhood/feed-viewer-exclusions.server";
import {
  communityHashtagIlikeOrFilter,
  communityKeywordIlikeOrFilter,
  communityPostTextMatchesHashtag,
  communityPostTextMatchesKeyword,
  normalizeCommunityHashtagQuery,
  sanitizeCommunityKeywordQuery,
} from "@/lib/community-feed/hashtag-discovery";
import { extractImageUrlsFromInterleavedContent, summarizeCommunityPostContent } from "@/lib/philife/interleaved-body-markdown";
import { richBlocksImageUrls } from "@/lib/community/imported-content-blocks";
import { collectPostImageSizeKeys } from "@/lib/community/post-image-sizes";
import { loadCommunityPostImageSizes } from "@/lib/community/post-image-sizes.server";
import { communityGlobalSearchFeedPreview } from "@/lib/search/global/semantics/domain-fields";
import {
  communityFeedTopBadges,
  isCommunityNoticeScheduled,
  selectCommunityFeedTopRows,
} from "@/lib/community-feed/community-feed-top-posts";

/** 동네 피드 offset 페이징 상한 — 라우트 `neighborhood-feed` 와 같은 값 */
export const COMMUNITY_FEED_MAX_OFFSET = 500;

function countCsvSelectColumns(selectList: string): number {
  return selectList.split(",").map((c) => c.trim()).filter(Boolean).length;
}

/** 개발·진단용 — `listNeighborhoodFeed` 가 채움(프로덕션 응답 본문에는 포함하지 않음) */
export type NeighborhoodFeedServerPerfMs = {
  /**
   * 메인 `community_posts` 구간 합 — `main_query_filter_prepare_ms` + `main_query_db_ms` + `main_query_postprocess_ms`.
   * (과거에는 DB await 만 포함했으나, 분해와 합계를 맞추기 위해 전 구간으로 통일)
   */
  community_query_main_ms: number;
  /** `buildFeedQuery` 동기 체인 구성(각 라운드 합) */
  main_query_filter_prepare_ms: number;
  /** Supabase 왕복(await) 합 — 라운드마다 1회 이상 */
  main_query_db_ms: number;
  /** 마지막 성공 응답 직후 ~ `rows` 확정까지(차단/이웃 필터·slice). 닉 제외 */
  main_query_postprocess_ms: number;
  /** `range` 전 DB가 돌려준 원시 행 수(필터 전) */
  main_query_row_count: number;
  /** 성공 시 사용한 select 문자열의 컬럼 개수(쉼표 분리) */
  main_query_selected_columns_count: number;
  /** 마지막 성공 라운드의 select 목록(진단용) */
  main_query_select_columns: string;
  /** eq / or / range 요약 */
  main_query_where_summary: string;
  /** order + range 요약 */
  main_query_order_summary: string;
  /** 차단/관심이웃 프리페치 + 닉네임 병렬 구간 합(벽시계 합, 순차 단계) */
  community_query_related_ms: number;
  community_result_transform_ms: number;
  main_query_rounds: number;
  post_return_count: number;
  image_url_count_approx: number;
  /** `fetchNicknamesForUserIds` 내부: profiles 1회 + 필요 시 test_users 1회 */
  nickname_query_rounds: number;
  /** 로그인 시 `fetchBlockedAuthorIdsForViewer` 가 실행한 Supabase `.from` 호출 수(캐시 히트면 0) */
  blocked_supabase_calls: number;
  neighbor_follow_query: 0 | 1;
  /** `fetchBlockedAuthorIdsForViewer` 단일 await 구간(내부 최대 6 parallel select) */
  related_blocked_filter_ms: number;
  /** `neighborOnly` 이고 로그인일 때만 `fetchNeighborFollowTargetIds` */
  related_neighbor_filter_ms: number;
  /** `fetchNicknamesForUserIds` 전체(배치 profiles + 필요 시 test_users) */
  related_nickname_ms: number;
  /**
   * 병렬 구간에서 각 다리 벽시계 합보다 큰 잔여(이벤트 루프·`topicsPromise`가 social과 겹칠 때 등).
   * `community_query_related_ms` ≈ max(social 다리) + nick + related_other_ms 가 아님 —
   * related_ms는 순차(social 벽시계 + nick 병렬 묶음 벽시계)이므로 other는 각 병렬 묶음의 잔여 합.
   */
  related_other_ms: number;
  /** 필터 통과 후 글 행 기준 고유 `user_id` 수 — 닉네임 배치 입력 크기 */
  related_distinct_author_ids: number;
};

export type NeighborhoodFeedPageResult = {
  posts: NeighborhoodFeedPostDTO[];
  hasMore: boolean;
  /**
   * 이번 요청에서 Supabase `range`로 실제 읽은 행 수(필터 전).
   * 필터로 반환 건수가 줄어도 offset은 이 값만큼 진행해야 페이지 경계에서 중복이 나지 않음.
   * latest keyset 모드에서는 scanned window length.
   */
  dbScannedCount: number;
  /**
   * `nextOffset` = 요청 `offset` + `pagingOffsetAdvance` — `recommended`/`popular` offset 모드.
   * latest keyset 모드는 보통 `posts.length` (호환용).
   */
  pagingOffsetAdvance: number;
  /** latest 계열 keyset — 다음 페이지 커서 (없으면 더 없음) */
  nextCursor?: { publishedAt: string; id: string } | null;
  /** `NODE_ENV === "development"` 일 때만 채움 — 라우트가 응답 헤더로 노출 */
  serverCommunityPerf?: NeighborhoodFeedServerPerfMs;
};

export async function listNeighborhoodFeed(options: {
  /**
   * `allLocations` 가 false(기본)일 때만 사용 — 해당 동네 `locations.id`.
   * `allLocations` 가 true 이면 지역 필터 없이 전체 글(주제·차단 등만 적용).
   */
  locationId?: string | null;
  /**
   * 시/군 LGU 피드(주소 SSOT 2단계) — LGU 행 + 같은 시/군의 예전 동네 행 id 전부. 있으면 `locationId` 대신 사용.
   */
  locationIds?: string[] | null;
  allLocations?: boolean;
  /** 피드 주제 slug — 동네 피드 섹션 `community_topics`와 동기. 미지정이면 전체 */
  category?: string | null;
  authorUserId?: string | null;
  /** 페이지당 개수 (기본 20, 최대 40) */
  limit?: number;
  offset?: number;
  /**
   * latest 계열 keyset cursor. 있으면 offset 대신 (published_at,id) DESC seek.
   * popular / recommended 는 무시하고 offset 유지.
   */
  cursor?: { publishedAt: string; id: string } | null;
  viewerUserId?: string | null;
  /** true면 로그인 필수 — 관심이웃 + 본인 글만 */
  neighborOnly?: boolean;
  /** `neighborOnly` 일 때 본인 글 빼기 — 내정보 › 관심이웃 화면(관심이웃이 쓴 글만, 시안 ②) */
  neighborOnlyExcludeSelf?: boolean;
  /** `neighborOnly` 일 때 관심이웃 한 명만 — 내 관심이웃이 아니면 빈 결과(남의 글 목록 조회 우회 방지) */
  neighborOnlyTargetId?: string | null;
  /**
   * 글 정렬(기본 `latest`).
   * - `popular` — `view_count`·`published_at` 내림차순.
   * - `recommended` — `feed-ranking` 점수(풀 max 200행, age=`published_at`) 후 `offset` 슬라이스.
   * - `latest` — `published_at DESC, id DESC` + keyset when cursor set.
   */
  feedSort?: CommunityFeedSortMode;
  /** 동네 섹션 주제 행 — 스킨·색·라벨 일치. 없으면 서버에서 로드 */
  topics?: CommunityTopicDTO[];
  /**
   * Body/title/summary exact hashtag discovery (`#tag` token).
   * Coarse ilike prefilter + exact tokenizer match (no structured tag table).
   */
  hashtag?: string | null;
  /** Free-text keyword (Global Search). Title/content/summary ILIKE — not author search. */
  q?: string | null;
  /**
   * 커뮤니티 상위노출 표시 재설계 (Owner 2026-11-04): 이 글들만 일반 목록과 **같은 카드 값**으로 읽는다
   * (`/api/ads/active` 위쪽 고정 글). `allLocations` 와 함께 쓴다. 공지·고정 후보는 읽지 않는다.
   */
  postIds?: string[] | null;
}): Promise<NeighborhoodFeedPageResult> {
  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return { posts: [], hasMore: false, dbScannedCount: 0, pagingOffsetAdvance: 0 };
  }

  const onlyPostIds = Array.isArray(options.postIds)
    ? [...new Set(options.postIds.map((id) => String(id ?? "").trim()).filter(Boolean))].slice(0, 40)
    : null;
  if (onlyPostIds && onlyPostIds.length === 0) {
    return { posts: [], hasMore: false, dbScannedCount: 0, pagingOffsetAdvance: 0 };
  }
  const pageSize = onlyPostIds ? onlyPostIds.length : Math.min(Math.max(options.limit ?? 20, 1), 40);
  const offset = Math.min(Math.max(options.offset ?? 0, 0), COMMUNITY_FEED_MAX_OFFSET);
  const hashtag = normalizeCommunityHashtagQuery(options.hashtag);
  const keywordQ = sanitizeCommunityKeywordQuery(options.q);
  const allLocations = options.allLocations === true;
  const lids = Array.isArray(options.locationIds)
    ? [...new Set(options.locationIds.map((x) => String(x ?? "").trim()).filter(Boolean))]
    : [];
  const lid = options.locationId?.trim() || lids[0] || "";
  if (!allLocations && !lid) return { posts: [], hasMore: false, dbScannedCount: 0, pagingOffsetAdvance: 0 };

  const collectPerf = process.env.NODE_ENV === "development";
  const blockedMetrics = { supabaseSelectCalls: 0 };
  const nickMetrics = { profileSelect: 0, testUsersSelect: 0 };
  let socialPreflightMs = 0;
  let mainPrepareMs = 0;
  let mainDbMs = 0;
  let mainPostprocessMs = 0;
  let mainRounds = 0;
  let nickMs = 0;
  let transformMs = 0;
  let relatedBlockedFilterMs = 0;
  let relatedNeighborFilterMs = 0;
  let relatedNicknameMs = 0;

  const v = options.viewerUserId?.trim() ?? "";
  const topicsPromise = options.topics ? Promise.resolve(options.topics) : loadPhilifeDefaultSectionTopics();

  /**
   * 2026-11-25 S4 — 로그인 목록(작성자 필터 없음)은 차단 관계·숨긴 글을 DB 함수 1번으로 읽는다(예전 2번).
   * 실패·함수 없음이면 null → 아래 기존 두 조회 그대로.
   */
  const exclusionsP =
    v && !options.authorUserId ? loadFeedViewerExclusions(sb, v) : Promise.resolve(null);

  /** 내 글 목록(작성자 = 나)은 차단 제외가 필요 없다 — 조회하지 않아 그 조회 실패로 내 글 목록이 막히지 않게(Owner 결정 1) */
  const authorIsViewer = Boolean(v && options.authorUserId && options.authorUserId === v);
  const blockedP: Promise<Set<string>> = v && !authorIsViewer
    ? (async () => {
        const t0 = performance.now();
        try {
          const combined = await exclusionsP;
          if (combined) {
            rememberBlockedAuthorIdsForViewer(v, combined.blockedAuthorIds);
            return combined.blockedAuthorIds;
          }
          return await fetchBlockedAuthorIdsForViewer(sb, v, collectPerf ? blockedMetrics : undefined);
        } finally {
          if (collectPerf) relatedBlockedFilterMs = performance.now() - t0;
        }
      })()
    : Promise.resolve(new Set<string>());

  const hiddenPostsP: Promise<Set<string>> =
    v && !options.authorUserId
      ? (async () => {
          const combined = await exclusionsP;
          if (combined) return combined.hiddenPostIds;
          try {
            const { data: hideRows, error: hideErr } = await sb
              .from("community_post_hides")
              .select("post_id")
              .eq("user_id", v);
            if (hideErr) return new Set<string>();
            return new Set(
              ((hideRows ?? []) as Array<{ post_id?: string }>)
                .map((row) => String(row.post_id ?? "").trim())
                .filter(Boolean)
            );
          } catch {
            return new Set<string>();
          }
        })()
      : Promise.resolve(new Set<string>());

  const neighborP: Promise<Set<string> | null> =
    v && options.neighborOnly === true
      ? (async () => {
          const t0 = performance.now();
          try {
            const ids = await fetchNeighborFollowTargetIds(sb, v, {
              includeSelf: options.neighborOnlyExcludeSelf !== true,
            });
            const one = options.neighborOnlyTargetId?.trim();
            if (one) return ids.has(one) && one !== v ? new Set([one]) : new Set<string>();
            return ids;
          } finally {
            if (collectPerf) relatedNeighborFilterMs = performance.now() - t0;
          }
        })()
      : Promise.resolve<Set<string> | null>(null);

  /**
   * 숨김·사용 중지 주제 slug (F5) — 공유 캐시라 보통 DB 호출 0, 다른 사전 조회와 병렬(추가 왕복 없음).
   * 메인 피드 「전체」 탭 후보(작성자·해시태그·검색어·글 id 지정 아님)일 때만 읽는다. 실패하면 빈 목록 = 거르지 않음(예전 동작).
   * 작성 글 목록·해시태그·검색·광고 고정 글(`postIds`)은 거르지 않는다 (재감사 2026-12-03 결정).
   */
  // 주제 칸(category)은 여기서 보지 않는다 — 정렬 전용 칩(추천·인기)은 category 에 slug 를 담아 와도 아래
  // `resolveNeighborhoodListSort` 가 주제 거름 없음(filterCat null)으로 바꾸므로, 「전체」 여부는 해석 뒤 `!filterCat` 로 정한다.
  // 호출자가 준 주제 목록에서 category 가 정렬 칩이 아닌 실제 주제면 「전체」가 아니다 → 숨김 목록을 읽지 않는다 (최종 점검 2026-12-03)
  const rawCategory = String(options.category ?? "").trim().toLowerCase();
  const categoryIsTopicFilter = Boolean(
    rawCategory &&
      options.topics?.some((t) => String(t.slug ?? "").trim().toLowerCase() === rawCategory && !t.is_feed_sort)
  );
  const mainFeedAllTabCandidate =
    !options.authorUserId?.trim() && !hashtag && !keywordQ && !onlyPostIds && !categoryIsTopicFilter;
  const hiddenTopicSlugsP: Promise<string[]> = mainFeedAllTabCandidate
    ? loadPhilifeHiddenTopicSlugsShared().catch(() => [])
    : Promise.resolve([]);

  const tSoc0 = performance.now();
  const [topics, blockExclude, hiddenPostIds, neighborOnlySet, hiddenTopicSlugs] = await Promise.all([
    topicsPromise,
    blockedP,
    hiddenPostsP,
    neighborP,
    hiddenTopicSlugsP,
  ]);
  socialPreflightMs = performance.now() - tSoc0;
  /** 관심이웃 0명 — DB 조회 없이 빈 결과 (관심이웃 설계 D) */
  if (neighborOnlySet && neighborOnlySet.size === 0) {
    return { posts: [], hasMore: false, dbScannedCount: 0, pagingOffsetAdvance: 0 };
  }

  const topicNameBySlug = buildPhilifeTopicNameLookup(topics);
  const topicNameEnBySlug = buildPhilifeTopicNameEnLookup(topics);
  const topicFeedSkinBySlug = buildPhilifeTopicFeedListSkinLookup(topics);
  const topicColorBySlug = buildPhilifeTopicColorLookup(topics);

  const fetchCount =
    hashtag || keywordQ
      ? Math.min(Math.max(pageSize * 5 + 1, pageSize + 1), 101)
      : pageSize + 1;
  const authorUserId = options.authorUserId?.trim();
  const sortIn: CommunityFeedSortMode = options.feedSort ?? "latest";
  const { filterCategory: filterCat, feedSort: effSort } = resolveNeighborhoodListSort(
    options.category,
    sortIn,
    topics
  );
  /** 메인 피드 「전체」(주제 거름 없음)일 때만 숨김 주제 글을 뺀다 — 주제 칩 목록은 이미 보이는 주제만 (F5) */
  const hiddenTopicSet =
    mainFeedAllTabCandidate && !filterCat ? buildHiddenTopicSlugSet(hiddenTopicSlugs, topics) : new Set<string>();
  /** 같은 「전체」에서 글 배지 이름·칩을 만드는 보이는 주제 목록에 없는 주제 글도 뺀다 (캐시 시차 때 slug 배지 방지) */
  const visibleTopicGate = mainFeedAllTabCandidate && !filterCat ? buildVisibleTopicSlugSet(topics) : null;

  const ORIGIN_TAIL = ", origin_kind, display_author_name, display_author_avatar_url, display_date";
  const FEED_SELECT_FULL =
    "id, user_id, title, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_question, is_deleted, is_hidden, status" +
    ORIGIN_TAIL;
  const FEED_SELECT_FULL_NO_TOPIC_SLUG =
    "id, user_id, title, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_question, is_deleted, is_hidden, status" +
    ORIGIN_TAIL;
  const FEED_SELECT_BASE =
    "id, user_id, title, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_deleted, is_hidden, status" +
    ORIGIN_TAIL;
  const FEED_SELECT_BASE_NO_TOPIC_SLUG =
    "id, user_id, title, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_deleted, is_hidden, status" +
    ORIGIN_TAIL;
  /** published_at kept; origin columns stripped */
  const FEED_SELECT_FULL_NO_ORIGIN =
    "id, user_id, title, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_question, is_deleted, is_hidden, status";
  const FEED_SELECT_FULL_NO_TOPIC_SLUG_NO_ORIGIN =
    "id, user_id, title, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_question, is_deleted, is_hidden, status";
  const FEED_SELECT_BASE_NO_ORIGIN =
    "id, user_id, title, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_deleted, is_hidden, status";
  const FEED_SELECT_BASE_NO_TOPIC_SLUG_NO_ORIGIN =
    "id, user_id, title, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_deleted, is_hidden, status";
  /** Pre-published_at DBs — no published_at, no origin */
  const FEED_SELECT_FULL_LEGACY =
    "id, user_id, title, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, is_question, is_deleted, is_hidden, status";
  const FEED_SELECT_FULL_NO_TOPIC_SLUG_LEGACY =
    "id, user_id, title, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, is_question, is_deleted, is_hidden, status";
  const FEED_SELECT_BASE_LEGACY =
    "id, user_id, title, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, is_deleted, is_hidden, status";
  const FEED_SELECT_BASE_NO_TOPIC_SLUG_LEGACY =
    "id, user_id, title, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, is_deleted, is_hidden, status";

  const keysetCursor =
    !hashtag &&
    !keywordQ &&
    effSort === "latest" &&
    options.cursor?.publishedAt?.trim() &&
    options.cursor?.id?.trim()
      ? { publishedAt: options.cursor.publishedAt.trim(), id: options.cursor.id.trim() }
      : null;
  const useKeyset = Boolean(keysetCursor);

  const buildFeedQuery = (
    selectCols: string,
    useTopicSlugFilter: boolean,
    rangeFrom: number,
    rangeToInclusive: number,
    chronologyCol: "published_at" | "created_at" = "published_at"
  ) => {
    const cols =
      (hashtag || keywordQ) && !selectCols.includes("content")
        ? selectCols.replace(/\btitle\b/, "title, content")
        : selectCols;
    let qq = sb.from("community_posts").select(cols).eq("status", COMMUNITY_POST_FEED_STATUS_ACTIVE);
    if (effSort === "popular") {
      /** 인기순 = 앱 표시 조회수(실제 + 어드민 더함 · info-share-read-audit-2026-12-05 §8) */
      qq = qq
        .order("display_view_count", { ascending: false })
        .order(chronologyCol, { ascending: false })
        .order("id", { ascending: false });
    } else {
      /* latest + recommended pool: Public chronology */
      qq = qq.order(chronologyCol, { ascending: false }).order("id", { ascending: false });
    }
    if (!allLocations) {
      qq =
        lids.length > 1
          ? qq.in("location_id", lids).not("location_id", "is", null)
          : qq.eq("location_id", lid).not("location_id", "is", null);
    }
    if (filterCat) {
      if (useTopicSlugFilter && cols.includes("topic_slug")) {
        qq = qq.eq("topic_slug", filterCat);
      } else {
        qq = qq.eq("category", filterCat);
      }
    }
    if (authorUserId) qq = qq.eq("user_id", authorUserId);
    /**
     * 관심이웃 글만 — DB 단계에서 거른다 (관심이웃 설계 D · 감사 E5). 예전에는 가져온 창(21건·추천 200건) 안에서만 걸러
     * 빈 페이지·누락이 났다. 아래 메모리 거름(`neighborOnlySet`)은 같은 조건이라 결과를 바꾸지 않는다.
     */
    if (neighborOnlySet) qq = qq.in("user_id", [...neighborOnlySet]);
    if (onlyPostIds) qq = qq.in("id", onlyPostIds);
    if (hashtag) {
      qq = qq.or(communityHashtagIlikeOrFilter(hashtag));
    }
    if (keywordQ) {
      const keywordOr = communityKeywordIlikeOrFilter(keywordQ);
      if (keywordOr) qq = qq.or(keywordOr);
    }
    if (useKeyset && keysetCursor && chronologyCol === "published_at") {
      qq = qq.or(communityFeedKeysetOrFilter(keysetCursor)).limit(fetchCount);
      return qq;
    }
    return qq.range(rangeFrom, rangeToInclusive);
  };

  const rangeForPage: [number, number] | null = effSort === "recommended" ? [0, 199] : null;
  let chronologyCol: "published_at" | "created_at" = "published_at";
  const runMainSelect = async (
    selectCols: string,
    useTopicSlugFilter: boolean,
    range: [number, number] | null
  ) => {
    const r0 = range?.[0] ?? offset;
    const r1 = range?.[1] ?? offset + fetchCount - 1;
    const tPrep = performance.now();
    const q = buildFeedQuery(selectCols, useTopicSlugFilter, r0, r1, chronologyCol);
    mainPrepareMs += performance.now() - tPrep;
    const tDb = performance.now();
    const res = await q;
    mainDbMs += performance.now() - tDb;
    mainRounds += 1;
    return res;
  };

  /**
   * 공지·관리자 고정 후보 (§F-5-2) — 메인 조회와 병렬 1회. 첫 페이지 상단에 올리고, 모든 페이지 일반 목록에서는 뺀다.
   * 실패(컬럼 미적용 등)하면 상단 없이 기존 목록 그대로.
   */
  const topNowIso = new Date().toISOString();
  const topNowMs = Date.parse(topNowIso);
  const topEligible = !authorUserId && !hashtag && !keywordQ && options.neighborOnly !== true && !onlyPostIds;
  /** 2026-11-19 — 모든 사용자·동네에 같은 조회라 서버 공유 캐시(60초 + 관리자 저장 시 즉시 만료). 노출 판정은 아래에서 현재 시각으로 */
  const topCandidatesP: Promise<Record<string, unknown>[]> = topEligible
    ? loadCommunityFeedTopCandidatesShared(FEED_SELECT_FULL, COMMUNITY_POST_FEED_STATUS_ACTIVE)
    : Promise.resolve([]);

  /**
   * 메인 글 목록 조회(열 없는 옛 DB 대비 단계 포함). 보는 사람과 상관없는 조회면 공유 캐시(20초·글 쓰기 시 즉시 지움),
   * 차단·숨긴 글·작성자 이름은 아래에서 매번 (공개 콘텐츠 공유 캐시 2단계).
   */
  let useTopicSlug = true;
  let effectiveSelectCols = FEED_SELECT_FULL;
  const runMainSelectTiers = async () => {
    let { data, error } = await runMainSelect(FEED_SELECT_FULL, true, rangeForPage);
    if (error && isMissingDbColumnError(error, "published_at")) {
      chronologyCol = "created_at";
      ({ data, error } = await runMainSelect(FEED_SELECT_FULL_LEGACY, true, rangeForPage));
      effectiveSelectCols = FEED_SELECT_FULL_LEGACY;
    }
    if (error && isMissingDbColumnError(error, "origin_kind")) {
      const noOrigin =
        chronologyCol === "published_at" ? FEED_SELECT_FULL_NO_ORIGIN : FEED_SELECT_FULL_LEGACY;
      ({ data, error } = await runMainSelect(noOrigin, true, rangeForPage));
      effectiveSelectCols = noOrigin;
    }
    if (error && isMissingDbColumnError(error, "display_date")) {
      const noDisplay = String(effectiveSelectCols).replace(/,\s*display_date/g, "");
      ({ data, error } = await runMainSelect(noDisplay, useTopicSlug, rangeForPage));
      effectiveSelectCols = noDisplay;
    }
    if (error && isMissingDbColumnError(error, "topic_slug")) {
      useTopicSlug = false;
      const noTopic =
        chronologyCol === "published_at" ? FEED_SELECT_FULL_NO_TOPIC_SLUG : FEED_SELECT_FULL_NO_TOPIC_SLUG_LEGACY;
      ({ data, error } = await runMainSelect(noTopic, false, rangeForPage));
      effectiveSelectCols = noTopic;
      if (error && isMissingDbColumnError(error, "origin_kind")) {
        const noTopicNoOrigin =
          chronologyCol === "published_at"
            ? FEED_SELECT_FULL_NO_TOPIC_SLUG_NO_ORIGIN
            : FEED_SELECT_FULL_NO_TOPIC_SLUG_LEGACY;
        ({ data, error } = await runMainSelect(noTopicNoOrigin, false, rangeForPage));
        effectiveSelectCols = noTopicNoOrigin;
      }
    }
    if (error && isMissingDbColumnError(error, "is_question")) {
      effectiveSelectCols =
        chronologyCol === "published_at"
          ? useTopicSlug
            ? FEED_SELECT_BASE
            : FEED_SELECT_BASE_NO_TOPIC_SLUG
          : useTopicSlug
            ? FEED_SELECT_BASE_LEGACY
            : FEED_SELECT_BASE_NO_TOPIC_SLUG_LEGACY;
      ({ data, error } = await runMainSelect(effectiveSelectCols, useTopicSlug, rangeForPage));
      if (error && isMissingDbColumnError(error, "origin_kind")) {
        effectiveSelectCols =
          chronologyCol === "published_at"
            ? useTopicSlug
              ? FEED_SELECT_BASE_NO_ORIGIN
              : FEED_SELECT_BASE_NO_TOPIC_SLUG_NO_ORIGIN
            : useTopicSlug
              ? FEED_SELECT_BASE_LEGACY
              : FEED_SELECT_BASE_NO_TOPIC_SLUG_LEGACY;
        ({ data, error } = await runMainSelect(effectiveSelectCols, useTopicSlug, rangeForPage));
      }
    }

    return { data, error };
  };
  const feedPageShareable = !authorUserId && !hashtag && !keywordQ && !neighborOnlySet && !onlyPostIds;
  const sharedPage = feedPageShareable
    ? await readCommunityFeedPageShared(
        [
          allLocations ? "all" : [...(lids.length > 0 ? lids : [lid])].sort().join(","),
          filterCat ?? "",
          effSort,
          useKeyset && keysetCursor ? `k:${keysetCursor.publishedAt}|${keysetCursor.id}` : `o:${offset}`,
          String(fetchCount),
        ],
        async () => {
          const r = await runMainSelectTiers();
          if (r.error || !Array.isArray(r.data)) {
            throw new CommunityFeedPageSharedReadError(String(r.error?.message ?? "community_feed_page_read_failed"));
          }
          return {
            rows: r.data as unknown as Record<string, unknown>[],
            effectiveSelectCols,
            chronologyCol,
            useTopicSlug,
          };
        }
      )
    : undefined;
  let data: unknown;
  let error: { message?: string } | null = null;
  if (sharedPage) {
    data = sharedPage.rows;
    effectiveSelectCols = sharedPage.effectiveSelectCols;
    chronologyCol = sharedPage.chronologyCol;
    useTopicSlug = sharedPage.useTopicSlug;
  } else {
    ({ data, error } = await runMainSelectTiers());
  }

  if (error || !Array.isArray(data)) {
    const empty: NeighborhoodFeedPageResult = { posts: [], hasMore: false, dbScannedCount: 0, pagingOffsetAdvance: 0 };
    if (collectPerf) {
      const maxSocLeg = Math.max(relatedBlockedFilterMs, relatedNeighborFilterMs);
      const relatedOtherSocial = Math.max(0, socialPreflightMs - maxSocLeg);
      const mainTotalErr = mainPrepareMs + mainDbMs;
      empty.serverCommunityPerf = {
        community_query_main_ms: Math.round(mainTotalErr),
        main_query_filter_prepare_ms: Math.round(mainPrepareMs),
        main_query_db_ms: Math.round(mainDbMs),
        main_query_postprocess_ms: 0,
        main_query_row_count: 0,
        main_query_selected_columns_count: 0,
        main_query_select_columns: "",
        main_query_where_summary: "",
        main_query_order_summary: "",
        community_query_related_ms: Math.round(socialPreflightMs),
        community_result_transform_ms: 0,
        main_query_rounds: mainRounds,
        post_return_count: 0,
        image_url_count_approx: 0,
        nickname_query_rounds: 0,
        blocked_supabase_calls: blockedMetrics.supabaseSelectCalls,
        neighbor_follow_query: options.neighborOnly === true && v ? 1 : 0,
        related_blocked_filter_ms: Math.round(relatedBlockedFilterMs),
        related_neighbor_filter_ms: Math.round(relatedNeighborFilterMs),
        related_nickname_ms: 0,
        related_other_ms: Math.round(relatedOtherSocial),
        related_distinct_author_ids: 0,
      };
    }
    return empty;
  }

  const topCandidates = (await topCandidatesP).filter((r) => {
    if (!isCommunityPostPubliclyVisible(r as never)) return false;
    const postId = String(r.id ?? "");
    if (hiddenPostIds.size > 0 && postId && hiddenPostIds.has(postId)) return false;
    if (blockExclude.has(String(r.user_id ?? ""))) return false;
    if (isFeedRowInHiddenTopic(r, hiddenTopicSet)) return false;
    return true;
  });
  const topRowsAll = selectCommunityFeedTopRows(topCandidates, { filterTopicSlug: filterCat, nowMs: topNowMs });
  const topIds = new Set(topRowsAll.map((r) => String(r.id ?? "")));
  /** 상단에 올린 글 + 시작 전 예약 공지는 일반 목록에서 뺀다 */
  const excludeFromList = new Set<string>(topIds);
  for (const r of topCandidates) {
    if (isCommunityNoticeScheduled(r, topNowMs)) excludeFromList.add(String(r.id ?? ""));
  }
  const isFirstPage = !useKeyset && offset === 0;

  const tSyncA = performance.now();
  const dbScannedCount = data.length;
  const rowsAfterPolicy = (data as unknown as Record<string, unknown>[]).filter((r) => {
    if (!isCommunityPostPubliclyVisible(r as never)) return false;
    const postId = String(r.id ?? "");
    if (excludeFromList.size > 0 && postId && excludeFromList.has(postId)) return false;
    if (hiddenPostIds.size > 0 && postId && hiddenPostIds.has(postId)) return false;
    if (isFeedRowInHiddenTopic(r, hiddenTopicSet)) return false;
    if (isFeedRowOutsideVisibleTopics(r, visibleTopicGate)) return false;
    const loc = r.location_id;
    if (!allLocations && (loc == null || String(loc).trim() === "")) return false;
    const uid = String(r.user_id ?? "");
    if (blockExclude.has(uid)) return false;
    if (neighborOnlySet && !neighborOnlySet.has(uid)) return false;
    if (
      hashtag &&
      !communityPostTextMatchesHashtag(
        {
          title: typeof r.title === "string" ? r.title : "",
          content: typeof r.content === "string" ? r.content : "",
          summary: typeof r.summary === "string" ? r.summary : "",
        },
        hashtag
      )
    ) {
      return false;
    }
    if (
      keywordQ &&
      !communityPostTextMatchesKeyword(
        {
          title: typeof r.title === "string" ? r.title : "",
          content: typeof r.content === "string" ? r.content : "",
          summary: typeof r.summary === "string" ? r.summary : "",
        },
        keywordQ
      )
    ) {
      return false;
    }
    return true;
  });
  let rows: Record<string, unknown>[];
  /** DB 창을 꽉 채웠으면 뒤에 행이 더 있을 수 있음(필터로 이번 페이지가 짧아도 다음 offset 필요) */
  let hasMore: boolean;
  if (effSort === "recommended") {
    const poolCap = 200;
    const rankedAll = rankByRecommended(rowsAfterPolicy, poolCap);
    const page = rankedAll.slice(offset, offset + pageSize);
    hasMore = offset + pageSize < rankedAll.length;
    rows = page;
  } else {
    hasMore = dbScannedCount === fetchCount;
    rows = rowsAfterPolicy.slice(0, pageSize);
  }
  /** 일반 목록 길이 — 페이지 진행(offset·cursor)은 상단 글을 세지 않는다 */
  const listRowCount = rows.length;
  if (isFirstPage && topRowsAll.length > 0) {
    rows = [...topRowsAll, ...rows];
  }

  const uids = [...new Set(rows.map((r) => String(r.user_id ?? "")).filter(Boolean))];
  mainPostprocessMs = performance.now() - tSyncA;
  const syncAfterMainMs = performance.now() - tSyncA;

  const nickPromise = (async () => {
    const t0 = performance.now();
    try {
      return await fetchNicknamesForUserIds(sb as never, uids, collectPerf ? nickMetrics : undefined);
    } finally {
      if (collectPerf) relatedNicknameMs = performance.now() - t0;
    }
  })();

  const locationCityPromise = loadLocationCitiesByIdsShared(
    sb,
    rows.map((r) => String((r as { location_id?: unknown }).location_id ?? "")),
  );

  const tNick0 = performance.now();
  const [nickMap, locationCityById, importPrincipalId] = await Promise.all([
    nickPromise,
    locationCityPromise,
    loadCommunityImportPrincipalUserId(sb),
  ]);
  nickMs = performance.now() - tNick0;

  const tSyncB = performance.now();
  const defaultSkin = normalizeCommunityFeedListSkin(undefined);
  const posts = rows.map((r) => {
    const uid = String(r.user_id ?? "");
    const locationId = String((r as { location_id?: unknown }).location_id ?? "").trim();
    const locationLabel = communityPostPublicRegionLabel({
      regionLguId: communityPostRegionLguIdOf(r),
      regionLabel: String(r.region_label ?? "").trim(),
      locationCity: locationId ? locationCityById.get(locationId) ?? null : null,
    });
    const topicUiSlug = neighborhoodPostTopicUiSlug(r);
    const imgs = Array.isArray(r.images) ? (r.images as unknown[]).filter((x): x is string => typeof x === "string") : [];
    /** DB summary만 읽는 hot path: 이미지 URL/깨진 마크다운을 응답에 다시 노출하지 않음 */
    const summaryRaw = summarizeCommunityPostContent(
      r.summary != null ? String(r.summary) : "",
      160
    );
    const keywordPreview = keywordQ
      ? communityGlobalSearchFeedPreview(
          {
            title: String(r.title ?? ""),
            content: String(r.content ?? ""),
            summary: r.summary != null ? String(r.summary) : "",
          },
          keywordQ,
          summaryRaw
        )
      : { content: summaryRaw, summary: summaryRaw };
    const content = keywordPreview.content;
    const isQuestion = Boolean(r.is_question);
    const feedSkin = topicFeedSkinBySlug.get(topicUiSlug) ?? defaultSkin;
    const topicColor = topicColorBySlug.get(topicUiSlug) ?? null;
    const author = resolveCommunityAuthorForFeedRow(
      {
        origin_kind: r.origin_kind,
        user_id: uid,
        display_author_name: r.display_author_name,
        display_author_avatar_url: r.display_author_avatar_url,
        profile_display_name: nickMap.get(uid) ?? null,
        profile_avatar_url: null,
        is_import_principal: isSameCommunityImportPrincipal(uid, importPrincipalId),
      },
      (ownerId) => (ownerId ? ownerId.slice(0, 8) : "")
    );
    const topBadges = topIds.has(String(r.id))
      ? communityFeedTopBadges(r, { filterTopicSlug: filterCat, nowMs: topNowMs })
      : null;
    return {
      id: String(r.id),
      ...(topBadges ? { is_notice: topBadges.isNotice, is_pinned: topBadges.isPinned } : {}),
      category: topicUiSlug,
      category_label: labelForNeighborhoodPostCategory(topicUiSlug, topicNameBySlug),
      category_name_en: labelForNeighborhoodPostCategoryEn(topicUiSlug, topicNameEnBySlug),
      feed_list_skin: feedSkin,
      topic_color: topicColor,
      is_question: isQuestion,
      title: String(r.title ?? ""),
      content,
      summary: keywordPreview.summary,
      location_id: String(r.location_id ?? (allLocations ? "" : lid)),
      location_label: locationLabel,
      images: imgs,
      view_count: Number(r.view_count ?? 0),
      like_count: Number(r.like_count ?? 0),
      comment_count: Number(r.comment_count ?? 0),
      created_at: communityPostPublicPublishedAt({
        published_at: r.published_at != null ? String(r.published_at) : null,
        created_at: r.created_at != null ? String(r.created_at) : null,
      }),
      published_at: communityPostPublicPublishedAt({
        published_at: r.published_at != null ? String(r.published_at) : null,
        created_at: r.created_at != null ? String(r.created_at) : null,
      }),
      display_date: r.display_date != null ? String(r.display_date) : null,
      author_name: author.display_name,
      author_avatar_url: author.avatar_url,
      author_id: uid,
      origin_kind: author.origin_kind,
      member_peer_user_id: author.member_peer_user_id,
    };
  });
  transformMs = syncAfterMainMs + (performance.now() - tSyncB);

  let finalPosts = posts;
  if (v && finalPosts.length > 0) {
    try {
      const authorMap = new Map(finalPosts.map((p) => [p.id, p.author_id]));
      const viewerMap = await fetchCommunityPostViewerStatesBatch(sb, v, finalPosts.map((p) => p.id), authorMap);
      finalPosts = finalPosts.map((p) => ({
        ...p,
        viewer: viewerMap.get(p.id),
      }));
    } catch {
      /* ignore */
    }
  }

  const main_query_where_summary = (() => {
    const parts = [`status.eq.${COMMUNITY_POST_FEED_STATUS_ACTIVE}`];
    if (allLocations) parts.push("scope=global");
    else parts.push("scope=location_id+not_null");
    if (filterCat) {
      if (useTopicSlug) parts.push(`filter=topic_slug.eq.${filterCat}`);
      else parts.push(`filter=category.eq.${filterCat}`);
    } else parts.push("filter=none");
    if (authorUserId) parts.push("user_id.eq");
    return parts.join(";");
  })();
  const r0 = rangeForPage?.[0] ?? offset;
  const r1 = rangeForPage?.[1] ?? offset + fetchCount - 1;
  const main_query_order_summary = (() => {
    const chrono = chronologyCol;
    const orderKey =
      effSort === "popular"
        ? `display_view_count.desc+${chrono}.desc+id.desc`
        : effSort === "recommended"
          ? `pool.200.${chrono}+rankByRecommended+slice`
          : useKeyset
            ? `${chrono}.desc+id.desc+keyset`
            : `${chrono}.desc+id.desc`;
    return `order=${orderKey};range=${r0}-${r1};window=${fetchCount};feedSort=${effSort};rankOffset=${effSort === "recommended" ? offset : 0}`;
  })();

  const maxSocialLeg = Math.max(relatedBlockedFilterMs, relatedNeighborFilterMs);
  const relatedOtherSocial = Math.max(0, socialPreflightMs - maxSocialLeg);
  const relatedOtherNick = Math.max(0, nickMs - relatedNicknameMs);
  const relatedOtherMs = relatedOtherSocial + relatedOtherNick;

  const mainTotalMs = mainPrepareMs + mainDbMs + mainPostprocessMs;

  const serverCommunityPerf: NeighborhoodFeedServerPerfMs | undefined = collectPerf
    ? {
        community_query_main_ms: Math.round(mainTotalMs),
        main_query_filter_prepare_ms: Math.round(mainPrepareMs),
        main_query_db_ms: Math.round(mainDbMs),
        main_query_postprocess_ms: Math.round(mainPostprocessMs),
        main_query_row_count: dbScannedCount,
        main_query_selected_columns_count: countCsvSelectColumns(effectiveSelectCols),
        main_query_select_columns: effectiveSelectCols,
        main_query_where_summary,
        main_query_order_summary,
        community_query_related_ms: Math.round(socialPreflightMs + nickMs),
        community_result_transform_ms: Math.round(transformMs),
        main_query_rounds: mainRounds,
        post_return_count: finalPosts.length,
        image_url_count_approx: finalPosts.reduce((n, p) => n + (Array.isArray(p.images) ? p.images.length : 0), 0),
        nickname_query_rounds: nickMetrics.profileSelect + nickMetrics.testUsersSelect,
        blocked_supabase_calls: blockedMetrics.supabaseSelectCalls,
        neighbor_follow_query: options.neighborOnly === true && v ? 1 : 0,
        related_blocked_filter_ms: Math.round(relatedBlockedFilterMs),
        related_neighbor_filter_ms: Math.round(relatedNeighborFilterMs),
        related_nickname_ms: Math.round(relatedNicknameMs),
        related_other_ms: Math.round(relatedOtherMs),
        related_distinct_author_ids: uids.length,
      }
    : undefined;

  /**
   * popular: fetch window = pageSize+1 (hasMore probe). Advance must exclude the probe
   * row or page2 skips the boundary item (FIRST DIVERGENCE).
   * latest keyset / recommended: advance by returned page length.
   * latest first-page offset (no cursor yet): keep scanned count (unchanged).
   */
  const pagingOffsetAdvance =
    effSort === "recommended" || (effSort === "latest" && useKeyset)
      ? listRowCount
      : effSort === "popular"
        ? resolvePopularPagingOffsetAdvance({ hasMore, pageSize, dbScannedCount })
        : dbScannedCount;
  const listPosts = finalPosts.filter((p) => !topIds.has(p.id));
  const last = listPosts[listPosts.length - 1];
  /**
   * offset 페이징 상한(라우트·쿼리 모두 500) 을 넘는 다음 페이지는 같은 페이지 반복이 된다 → 끝으로 처리 (CM-P2-06).
   * keyset(최신·필터 없음)은 상한과 무관.
   */
  const offsetPagingExhausted =
    !(effSort === "latest" && !hashtag && !keywordQ) &&
    offset + pagingOffsetAdvance > COMMUNITY_FEED_MAX_OFFSET;
  const pageHasMore = hasMore && !offsetPagingExhausted;
  /** 해시태그·검색은 keyset 을 쓰지 않으므로 cursor 를 내지 않는다 — offset 으로 다음 페이지 (CM-P2-05) */
  /**
   * 다음 페이지 기준점 — 거름을 통과한 글을 이번에 모두 돌려줬으면(통과 수 ≤ 페이지 크기) 마지막으로 **읽은** 행,
   * 아니면 마지막으로 돌려준 글. 예전엔 돌려준 글만 봐서, 읽은 창이 전부 걸러지면(숨김·차단 주제 글만 연속)
   * 기준점이 null 이 되어 다음 페이지가 멈췄다 (2026-12-03 재감사 낮음 결함).
   */
  const scannedRows = data as unknown as Record<string, unknown>[];
  const scannedLast = scannedRows.length > 0 ? scannedRows[scannedRows.length - 1] : null;
  const cursorFromScanned =
    rowsAfterPolicy.length <= pageSize && scannedLast && String(scannedLast.id ?? "").trim()
      ? {
          publishedAt: String(scannedLast.published_at || scannedLast.created_at || ""),
          id: String(scannedLast.id),
        }
      : null;
  const cursorFromReturned = last ? { publishedAt: last.published_at || last.created_at, id: last.id } : null;
  const nextCursor =
    pageHasMore && effSort === "latest" && !hashtag && !keywordQ
      ? (cursorFromScanned && cursorFromScanned.publishedAt ? cursorFromScanned : cursorFromReturned)
      : null;
  return {
    posts: finalPosts,
    hasMore: pageHasMore,
    dbScannedCount,
    pagingOffsetAdvance,
    nextCursor,
    ...(serverCommunityPerf ? { serverCommunityPerf } : {}),
  };
}

export async function getNeighborhoodPostDetail(
  postId: string,
  options?: {
    viewerUserId?: string | null;
    /** 이름 없는 작성자 대체 이름 언어(보는 사람) — 없으면 요청 언어 (재감사 2026-11-27) */
    lang?: AppLanguageCode;
    /** 글 수정 화면 — 공유 캐시를 건너뛰고 DB 를 직접 읽는다 */
    fresh?: boolean;
    /** 게시물 번역(2026-12-04) — 보기 자격·차단만 필요하고 좋아요·저장 등 보는 사람 상태(조회 약 6회)는 읽지 않는다 */
    skipViewerState?: boolean;
  }
): Promise<NeighborhoodFeedPostDTO | null> {
  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return null;
  }

  const v = options?.viewerUserId?.trim() ?? "";
  const DETAIL_ORIGIN = ", origin_kind, display_author_name, display_author_avatar_url, display_date";
  const DETAIL_SELECT_FULL =
    "id, user_id, title, content, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_question, is_deleted, is_hidden, status" +
    DETAIL_ORIGIN;
  const DETAIL_SELECT_FULL_NO_TOPIC_SLUG =
    "id, user_id, title, content, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_question, is_deleted, is_hidden, status" +
    DETAIL_ORIGIN;
  const DETAIL_SELECT_BASE =
    "id, user_id, title, content, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_deleted, is_hidden, status" +
    DETAIL_ORIGIN;
  const DETAIL_SELECT_BASE_NO_TOPIC_SLUG =
    "id, user_id, title, content, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_deleted, is_hidden, status" +
    DETAIL_ORIGIN;
  const DETAIL_SELECT_FULL_NO_ORIGIN =
    "id, user_id, title, content, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_question, is_deleted, is_hidden, status";
  const DETAIL_SELECT_FULL_NO_TOPIC_SLUG_NO_ORIGIN =
    "id, user_id, title, content, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_question, is_deleted, is_hidden, status";
  const DETAIL_SELECT_BASE_NO_ORIGIN =
    "id, user_id, title, content, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_deleted, is_hidden, status";
  const DETAIL_SELECT_BASE_NO_TOPIC_SLUG_NO_ORIGIN =
    "id, user_id, title, content, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, published_at, is_deleted, is_hidden, status";
  const DETAIL_SELECT_FULL_LEGACY =
    "id, user_id, title, content, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, is_question, is_deleted, is_hidden, status";
  const DETAIL_SELECT_FULL_NO_TOPIC_SLUG_LEGACY =
    "id, user_id, title, content, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, is_question, is_deleted, is_hidden, status";
  const DETAIL_SELECT_BASE_LEGACY =
    "id, user_id, title, content, summary, category, topic_slug, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, is_deleted, is_hidden, status";
  const DETAIL_SELECT_BASE_NO_TOPIC_SLUG_LEGACY =
    "id, user_id, title, content, summary, category, images, location_id, region_label, region_lgu_id, view_count:display_view_count, like_count:display_like_count, comment_count, created_at, is_deleted, is_hidden, status";

  /** 보는 사람 조건(공개 글 또는 내 글) — 공유 캐시는 조건 없이 읽고 같은 조건을 캐시 뒤에서 건다 */
  const applyViewerFilter = <Q extends { or: (f: string) => Q; eq: (c: string, v: string) => Q }>(q: Q): Q =>
    v ? q.or(`status.eq.${COMMUNITY_POST_FEED_STATUS_ACTIVE},user_id.eq.${v}`) : q.eq("status", COMMUNITY_POST_FEED_STATUS_ACTIVE);

  const loadDetailRowTiers = async (filtered: boolean) => {
    const fetchDetailRow = async (cols: string) => {
      const q = sb.from("community_posts").select(cols).eq("id", postId);
      return (filtered ? applyViewerFilter(q) : q).maybeSingle();
    };
    let useTopicSlugDetail = true;
    let detailHasPublishedAt = true;
    /**
     * 순서 7 (§14): 출처·본문 블록·공지/고정 열을 본문 조회와 한 번에 (이전: 같은 행을 `loadPostAttributionAndBlocks` 로 한 번 더).
     * 열이 없는 옛 DB 면 아래 기존 단계 + 별도 조회 그대로.
     */
    let detailExtrasInRow = true;
    let { data, error } = await fetchDetailRow(DETAIL_SELECT_FULL + POST_DETAIL_EXTRAS_SELECT_TAIL);
    if (error) {
      detailExtrasInRow = false;
      ({ data, error } = await fetchDetailRow(DETAIL_SELECT_FULL));
    }
    if (error && isMissingDbColumnError(error, "published_at")) {
      detailHasPublishedAt = false;
      ({ data, error } = await fetchDetailRow(DETAIL_SELECT_FULL_LEGACY));
    }
    if (error && isMissingDbColumnError(error, "origin_kind")) {
      ({ data, error } = await fetchDetailRow(
        detailHasPublishedAt ? DETAIL_SELECT_FULL_NO_ORIGIN : DETAIL_SELECT_FULL_LEGACY
      ));
    }
    if (error && isMissingDbColumnError(error, "display_date")) {
      ({ data, error } = await fetchDetailRow(
        String(
          detailHasPublishedAt
            ? useTopicSlugDetail
              ? DETAIL_SELECT_FULL
              : DETAIL_SELECT_FULL_NO_TOPIC_SLUG
            : useTopicSlugDetail
              ? DETAIL_SELECT_FULL_LEGACY
              : DETAIL_SELECT_FULL_NO_TOPIC_SLUG_LEGACY
        ).replace(/,\s*display_date/g, "")
      ));
    }
    if (error && isMissingDbColumnError(error, "topic_slug")) {
      useTopicSlugDetail = false;
      ({ data, error } = await fetchDetailRow(
        detailHasPublishedAt ? DETAIL_SELECT_FULL_NO_TOPIC_SLUG : DETAIL_SELECT_FULL_NO_TOPIC_SLUG_LEGACY
      ));
      if (error && isMissingDbColumnError(error, "origin_kind")) {
        ({ data, error } = await fetchDetailRow(
          detailHasPublishedAt
            ? DETAIL_SELECT_FULL_NO_TOPIC_SLUG_NO_ORIGIN
            : DETAIL_SELECT_FULL_NO_TOPIC_SLUG_LEGACY
        ));
      }
    }
    if (error && isMissingDbColumnError(error, "is_question")) {
      ({ data, error } = await fetchDetailRow(
        detailHasPublishedAt
          ? useTopicSlugDetail
            ? DETAIL_SELECT_BASE
            : DETAIL_SELECT_BASE_NO_TOPIC_SLUG
          : useTopicSlugDetail
            ? DETAIL_SELECT_BASE_LEGACY
            : DETAIL_SELECT_BASE_NO_TOPIC_SLUG_LEGACY
      ));
      if (error && isMissingDbColumnError(error, "origin_kind")) {
        ({ data, error } = await fetchDetailRow(
          detailHasPublishedAt
            ? useTopicSlugDetail
              ? DETAIL_SELECT_BASE_NO_ORIGIN
              : DETAIL_SELECT_BASE_NO_TOPIC_SLUG_NO_ORIGIN
            : useTopicSlugDetail
              ? DETAIL_SELECT_BASE_LEGACY
              : DETAIL_SELECT_BASE_NO_TOPIC_SLUG_LEGACY
        ));
      }
    }

    return { data, error, detailExtrasInRow };
  };

  /**
   * 글 상세 공유 캐시 (설계 2026-12-01 §4 1단계) — 글 행은 보는 사람과 상관없다.
   * 작성자 이름·차단·내 반응은 아래에서 매번. 글 수정 화면(`fresh`)은 캐시를 건너뛴다.
   */
  /** 저장 수(레거시 🔖 N · info-share-read-audit-2026-12-05 §4 S2) — 글 행과 같은 공유 캐시에 싣는다 */
  const countSaves = async (): Promise<number> => {
    const { count, error } = await sb
      .from("community_post_saves")
      .select("id", { count: "exact", head: true })
      .eq("post_id", postId);
    return error ? 0 : Math.max(0, Number(count ?? 0));
  };
  const shared = options?.fresh ? undefined : await readCommunityPostDetailRowShared(postId, async () => {
    const [r, saveCount] = await Promise.all([loadDetailRowTiers(false), countSaves()]);
    if (r.error) throw new PostDetailSharedReadError(String(r.error.message ?? "community_post_detail_read_failed"));
    if (!r.data) throw new PostDetailSharedNotFound();
    return {
      row: { ...(r.data as unknown as Record<string, unknown>), save_count: saveCount },
      detailExtrasInRow: r.detailExtrasInRow,
    };
  });
  let row: Record<string, unknown>;
  let detailExtrasInRow: boolean;
  if (shared === null) return null;
  if (shared) {
    const st = String(shared.row.status ?? "");
    if (st !== COMMUNITY_POST_FEED_STATUS_ACTIVE && !(v && String(shared.row.user_id ?? "") === v)) return null;
    row = shared.row;
    detailExtrasInRow = shared.detailExtrasInRow;
  } else {
    const [direct, saveCount] = await Promise.all([loadDetailRowTiers(true), countSaves()]);
    if (direct.error || !direct.data) return null;
    row = { ...(direct.data as unknown as Record<string, unknown>), save_count: saveCount };
    detailExtrasInRow = direct.detailExtrasInRow;
  }
  if (!isCommunityPostPubliclyVisible(row as never) && String(row.user_id ?? "") !== v) return null;
  // Missing location_id must not hide a publicly visible post (incl. imported travel info).
  // Feed/Detail identity is community_posts.id — align with like/comment eligibility.

  const uid = String(row.user_id ?? "");
  const detailTopicSlug = neighborhoodPostTopicUiSlug(row);
  const [blocked, profileMap, topics, locationCityById, postExtras, importPrincipalId, topicPopularRows] =
    await Promise.all([
    v ? fetchBlockedAuthorIdsForViewer(sb, v) : Promise.resolve(new Set<string>()),
    (options?.lang ? Promise.resolve(options.lang) : resolveRequestAppLanguageOr("en")).then((lang) =>
      fetchAuthorPublicProfilesForUserIds(sb as never, [uid], lang)
    ),
    loadPhilifeDefaultSectionTopics(),
    loadLocationCitiesByIdsShared(sb, [String(row.location_id ?? "")]),
    // Explicit attribution policy columns on community_posts — NOT origin_kind (+ imported structured body, same read).
    detailExtrasInRow
      ? Promise.resolve(postExtrasFromCommunityPostRow(row, true))
      : loadPostAttributionAndBlocks(sb, postId),
    loadCommunityImportPrincipalUserId(sb),
    /** 같은 주제 인기글 (레거시 「근처 동네생활 인기글」 · §6 ⑨) — 공유 캐시, 번역 등 보는 사람 상태가 필요 없는 호출은 건너뜀 */
    options?.skipViewerState ? Promise.resolve([] as CommunityTopicPopularRow[]) : loadCommunityTopicPopularRows(sb, detailTopicSlug),
  ]);
  if (v && blocked.has(uid)) return null;
  const sourceAttribution = postExtras.attribution;

  const locationId = String(row.location_id ?? "").trim();
  const locationLabel = communityPostPublicRegionLabel({
    regionLguId: communityPostRegionLguIdOf(row),
    regionLabel: String(row.region_label ?? "").trim(),
    locationCity: locationId ? locationCityById.get(locationId) ?? null : null,
  });
  const topicNameBySlug = buildPhilifeTopicNameLookup(topics);
  const topicNameEnBySlug = buildPhilifeTopicNameEnLookup(topics);
  const topicFeedSkinBySlug = buildPhilifeTopicFeedListSkinLookup(topics);
  const topicColorBySlug = buildPhilifeTopicColorLookup(topics);
  const topicUiSlug = neighborhoodPostTopicUiSlug(row);
  const imgs = Array.isArray(row.images) ? (row.images as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const content = String(row.content ?? "");
  const storedSummary = summarizeCommunityPostContent(
    row.summary != null ? String(row.summary) : "",
    160
  );
  const isQuestion = Boolean(row.is_question);
  const defaultSkin = normalizeCommunityFeedListSkin(undefined);
  const authorProfile = profileMap.get(uid);
  const hasHashtags = extractHashtagPreview(`${String(row.title ?? "")}\n${content}`, 1).length > 0;
  /** 사진 원래 크기 — 받기 전 자리를 원래 비율로 (본문 사진·첨부·가져온 글 블록 모두 · 공유 캐시) */
  const imageSizeKeys = collectPostImageSizeKeys([
    ...imgs,
    ...extractImageUrlsFromInterleavedContent(content),
    ...(postExtras.contentBlocks?.length ? richBlocksImageUrls(postExtras.contentBlocks) : []),
  ]);
  const [viewer, viewerKeywordAlerts, imageSizes] = await Promise.all([
    v && !options?.skipViewerState ? fetchCommunityPostViewerState(sb, v, postId, uid) : Promise.resolve(undefined),
    /** 내 키워드 알림(✓ 표시) — 태그가 있는 글만 · 상세 첫 조회에 같이 (§7 요청 예산) */
    v && !options?.skipViewerState && hasHashtags
      ? listCommunityKeywordAlerts(sb, v)
          .then((rows) => rows.map((r) => r.keyword))
          .catch(() => [] as string[])
      : Promise.resolve(undefined),
    imageSizeKeys.length ? loadCommunityPostImageSizes(sb, postId, imageSizeKeys) : Promise.resolve({}),
  ]);
  /** 탈퇴 회원 = 공개 신원에 아이디가 없고 이름이 탈퇴 표식 (탈퇴 처리 `admin-user-deletion.ts`) */
  const authorWithdrawn =
    !!authorProfile && !authorProfile.dibayId && (authorProfile.nickname ?? "").trim() === WITHDRAWN_MEMBER_NICKNAME;
  const author = resolveCommunityAuthorForFeedRow(
    {
      origin_kind: row.origin_kind,
      user_id: uid,
      display_author_name: row.display_author_name,
      display_author_avatar_url: row.display_author_avatar_url,
      profile_display_name: authorProfile?.displayName ?? null,
      profile_avatar_url: authorProfile?.avatarUrl ?? null,
      is_import_principal: isSameCommunityImportPrincipal(uid, importPrincipalId),
    },
    /** 이름이 없으면 빈 값 → 화면이 「회원」 (예전: 회원 고유번호 8자리를 이름으로 · 감사 R11) */
    () => ""
  );
  const topicPopularPosts: NeighborhoodFeedPostDTO[] = topicPopularRows
    .filter((p) => p.id !== String(row.id) && !(v && blocked.has(p.user_id)))
    .slice(0, COMMUNITY_TOPIC_POPULAR_LIMIT)
    .map((p) => ({
      id: p.id,
      category: detailTopicSlug,
      category_label: labelForNeighborhoodPostCategory(detailTopicSlug, buildPhilifeTopicNameLookup(topics)),
      category_name_en: labelForNeighborhoodPostCategoryEn(detailTopicSlug, buildPhilifeTopicNameEnLookup(topics)),
      feed_list_skin: normalizeCommunityFeedListSkin(undefined),
      topic_color: null,
      is_question: p.is_question,
      title: p.title,
      summary: p.summary,
      content: "",
      location_id: "",
      location_label: p.region_label,
      images: p.images,
      view_count: p.view_count,
      like_count: p.like_count,
      comment_count: p.comment_count,
      created_at: p.published_at,
      published_at: p.published_at,
      author_name: "",
      author_id: p.user_id,
    }));

  return {
    id: String(row.id),
    category: topicUiSlug,
    category_label: labelForNeighborhoodPostCategory(topicUiSlug, topicNameBySlug),
    category_name_en: labelForNeighborhoodPostCategoryEn(topicUiSlug, topicNameEnBySlug),
    feed_list_skin: topicFeedSkinBySlug.get(topicUiSlug) ?? defaultSkin,
    topic_color: topicColorBySlug.get(topicUiSlug) ?? null,
    is_question: isQuestion,
    title: String(row.title ?? ""),
    content,
    summary: storedSummary || summarizeCommunityPostContent(content, 160),
    location_id: String(row.location_id ?? ""),
    location_label: locationLabel,
    images: imgs,
    view_count: Number(row.view_count ?? 0),
    like_count: Number(row.like_count ?? 0),
    comment_count: Number(row.comment_count ?? 0),
    created_at: communityPostPublicPublishedAt({
      published_at: row.published_at != null ? String(row.published_at) : null,
      created_at: row.created_at != null ? String(row.created_at) : null,
    }),
    published_at: communityPostPublicPublishedAt({
      published_at: row.published_at != null ? String(row.published_at) : null,
      created_at: row.created_at != null ? String(row.created_at) : null,
    }),
    display_date: row.display_date != null ? String(row.display_date) : null,
    author_name: authorWithdrawn ? "" : author.display_name,
    author_avatar_url: authorWithdrawn ? null : author.avatar_url,
    author_id: uid,
    /** 관심이웃 줄의 @아이디 (Owner 지시 · §6 ⑦) — 회원 글만 */
    author_dibay_id: author.member_peer_user_id && !authorWithdrawn ? authorProfile?.dibayId?.trim() || null : null,
    author_withdrawn: authorWithdrawn,
    origin_kind: author.origin_kind,
    /** 탈퇴 작성자는 관심이웃·차단 대상 아님 — ⋯ 의 관심이웃·안내 줄 없음 (§6 「탈퇴 작성자」) */
    member_peer_user_id: authorWithdrawn ? null : author.member_peer_user_id,
    save_count: Math.max(0, Number(row.save_count ?? 0)),
    ...(Object.keys(imageSizes).length ? { image_sizes: imageSizes } : {}),
    topic_popular_posts: topicPopularPosts,
    ...(viewerKeywordAlerts ? { viewer_keyword_alerts: viewerKeywordAlerts } : {}),
    source_attribution: sourceAttribution
      ? {
          sourceName: sourceAttribution.sourceName,
          canonicalUrl: sourceAttribution.canonicalUrl,
          sourcePublishedAt:
            sourceAttribution.sourcePublishedAt ??
            (row.display_date != null ? String(row.display_date) : null),
        }
      : row.display_date != null
        ? {
            sourceName: "",
            canonicalUrl: null,
            sourcePublishedAt: String(row.display_date),
          }
        : null,
    content_blocks: postExtras.contentBlocks,
    ...(postExtras.topFields
      ? (() => {
          // 상세 머리: 공지(노출 중) · 고정(전체 피드 또는 카테고리 범위 어느 쪽이든)
          const nowMs = Date.now();
          const b = communityFeedTopBadges(postExtras.topFields, { filterTopicSlug: null, nowMs });
          const pinnedInTopic = communityFeedTopBadges(postExtras.topFields, {
            filterTopicSlug: String(postExtras.topFields.topic_slug ?? ""),
            nowMs,
          }).isPinned;
          return { is_notice: b.isNotice, is_pinned: b.isPinned || pinnedInTopic };
        })()
      : {}),
    ...(viewer ? { viewer } : {}),
  };
}

/**
 * 상세 하단「이 글과 비슷한 게시글」— 동일 지역 + 동일 주제(slug) 우선, 부족 시 동일 지역 전체.
 */
export async function listNeighborhoodSimilarPosts(
  current: NeighborhoodFeedPostDTO,
  options?: { viewerUserId?: string | null; limit?: number }
): Promise<NeighborhoodFeedPostDTO[]> {
  const cap = Math.min(Math.max(options?.limit ?? 6, 1), 10);
  const v = options?.viewerUserId ?? null;
  const lid = (current.location_id ?? "").trim();
  if (!lid) return [];

  const primary = await listNeighborhoodFeed({
    allLocations: false,
    locationId: lid,
    category: current.category || null,
    limit: 20,
    offset: 0,
    viewerUserId: v,
    feedSort: "latest",
  });
  const out: NeighborhoodFeedPostDTO[] = [];
  const seen = new Set<string>([current.id]);
  for (const p of primary.posts) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
    if (out.length >= cap) return out;
  }
  if (out.length >= cap) return out;

  const fill = await listNeighborhoodFeed({
    allLocations: false,
    locationId: lid,
    category: null,
    limit: 25,
    offset: 0,
    viewerUserId: v,
    feedSort: "latest",
  });
  for (const p of fill.posts) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
    if (out.length >= cap) break;
  }
  return out;
}

export async function listNeighborhoodComments(postId: string, viewerUserId?: string | null): Promise<NeighborhoodCommentNode[]> {
  const { comments } = await listCommunityPostComments(postId, viewerUserId);
  return flatCommentsToNeighborhoodTree(comments);
}
