"use client";

import { TRADE_FEED_MOBILE_COLUMN_COUNT } from "@/lib/posts/trade-feed-layout-classes";
import { useTradeListingVisibilityRemoval } from "@/lib/trade/listing-visibility/listing-visibility-client";
import { useRefetchOnPageShowRestore } from "@/lib/ui/use-refetch-on-page-show";
import { planTradeGridFeedAds } from "@/lib/trade/marketplace/plan-trade-grid-feed-ads";
import { useGridColumnCount } from "@/lib/trade/marketplace/use-grid-column-count";
import {
  TradeListSectionDivider,
  shouldShowTradeListSectionDivider,
} from "@/components/trade/TradeListSectionDivider";
import { TradeSellEmptyAction } from "@/components/trade/TradeSellCta";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  primeTradeFeedCache,
  readFreshTradeFeedClientCache,
  type GetPostsByCategoryOptions,
  type PostSort,
} from "@/lib/posts/getPostsByCategory";
import {
  TRADE_POST_LIST_CACHE_INVALIDATED,
  getPostsForHome,
  invalidateHomePostsCache,
  type GetPostsForHomeOptions,
} from "@/lib/posts/getPostsForHome";
import type { JobListingKindFilter } from "@/lib/jobs/matches-job-listing-kind";
import { getFavoriteStatusForPosts } from "@/lib/favorites/getFavoriteStatusForPosts";
import { POST_FAVORITE_CHANGED_EVENT } from "@/lib/favorites/post-favorite-events";
import type { PostWithMeta } from "@/lib/posts/schema";
import type { CategoryWithSettings } from "@/lib/categories/types";
import { PostCard } from "./PostCard";
import type { PostListMenuAction } from "./PostListMenuBottomSheet";
import { CategoryEmptyState } from "@/components/category/CategoryEmptyState";
import { TradeListErrorState } from "@/components/trade/TradeListErrorState";
import { useTradeMarketplaceLocationHydrate } from "@/lib/trade/location/use-trade-marketplace-location-hydrate";
import type { DibayPtrOutcome } from "@/lib/ui/ptr/dibay-ptr-ssot";
import {
  buildTradeLocationHref,
  parseTradeLocationScopeFromSearchParams,
  peekTradeLguDisplayLabel,
} from "@/lib/trade/location/trade-location-scope";
import { marketplaceFeedLocationExtras } from "@/lib/trade/marketplace/client-location-fetch";
import { sanitizeMarketplaceQueryText } from "@/lib/trade/marketplace/query-contract";
import { parseMarketplacePublicTradeState } from "@/lib/trade/marketplace/public-listing-status";
import { rememberTradeListReturnHref } from "@/lib/trade/location/trade-list-return-href";
import { buildTradeMarketListScrollRouteKey } from "@/lib/trade/location/trade-market-list-scroll-restore";
import { useTradeMarketSelectedListingReturn } from "@/lib/trade/location/use-trade-market-list-scroll-restore";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  parseCompositionFilterSearchParams,
  resolveTradeCompositionForCategory,
  sanitizeCompositionFilterSelection,
  type CompositionFilterSelection,
} from "@/lib/trade/category-form";
import {
  marketplaceBrowseStateIdentityKey,
  parseMarketplaceBrowseStateFromSearchParams,
} from "@/lib/trade/marketplace/marketplace-browse-state";
import {
  commitTradeListPresentationSession,
  peekTradeListPresentationSessionForIdentity,
} from "@/lib/trade/marketplace/trade-list-presentation-session";

 import { computeTradeFeedKey, computeTradeFeedKeyForMarketParent } from "@/lib/posts/trade-feed-key";
import { tradeMarketPath } from "@/lib/categories/tradeMarketPath";
import { TRADE_FEED_LIST_END_CLEARANCE_CLASS, TRADE_FEED_LIST_WRAP_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import { recordTradeListMetric } from "@/lib/runtime/trade-list-entry-debug";
import { capRecordByOldestTimestamps } from "@/lib/http/memory-map-prune";
import { DibaySpinner } from "@/components/ui/DibaySpinner";
import { TradeListLoadMoreFooter } from "@/components/trade/TradeListLoadMoreFooter";
import { awaitTradeListLoadMoreMinDelay } from "@/lib/trade/trade-list-load-more-delay";
import { TradeMarketPullRefreshRegister } from "@/components/trade/TradeMarketPullRefreshRegister";
import { resolveTradeMarketPullRefreshRouteKey } from "@/lib/trade/trade-market-pull-refresh-surface";
import { Fragment } from "react";
import { FeedAdBannerCarousel } from "@/components/ads/FeedAdBannerCarousel";
import { feedAdPoolRefreshDelayMs, type FeedAdPublicCampaign } from "@/lib/ads/feed-ad-public-projection";
import {
  feedAdSlotSeed,
  shouldInjectFeedAdAtContentIndex,
} from "@/lib/ads/feed-ad-slot-policy";
import { getOrCreateFeedAdSessionId, renewFeedAdSessionId } from "@/lib/ads/feed-ad-session";
import { runSingleFlight } from "@/lib/http/run-single-flight";
import {
  fetchTradeListingVisibility,
  mergeFavoriteMapWithServer,
  reconcileTradeRowsWithVisibility,
} from "@/lib/trade/marketplace/trade-list-visibility-reconcile";
import {
  TradeShowcaseCard,
  TradeShowcaseGrid,
  TradeShowcaseMoreButton,
  useTradeShowcasePaging,
  TradeShowcaseSheet,
  useTradeShowcaseItems,
} from "@/components/trade/TradeShowcaseSection";
import { planTradeShowcaseInterleave, type TradeShowcaseItem } from "@/lib/trade/showcase/trade-showcase-model";
import { filterTradeShowcaseForSearch } from "@/lib/trade/showcase/trade-showcase-filter";

const ROUTE_PREFETCH_TS_MAX_KEYS = 120;

interface PostListByCategoryProps {
  categoryId: string;
  /** 스킨 적용용 (일반/부동산/중고차/알바/환전) */
  category?: CategoryWithSettings | null;
  sort?: PostSort;
  /** 상위+주제 OR 조회 시 id 목록. `tradeFeedServerResolution` 이면 무시 */
  filterCategoryIds?: string[];
  /**
   * true: `/api/trade/feed?tradeMarketParent=` 로 서버에서 카테고리 트리 펼침 — 홈·마켓·bootstrap 단일 소스
   */
  tradeFeedServerResolution?: boolean;
  /** `tradeFeedServerResolution` 일 때 `?topic=` (주제 칩) */
  tradeTopicParam?: string;
  /** 알바 마켓: 구인/구직 메타 필터 */
  jobsListingKind?: JobListingKindFilter;
  /** 알바: 근무 형태 DB 필터 (`je=`) */
  jobEmploymentType?: string;
  /** 알바: 오늘 근무 가능 */
  todayAvailable?: boolean;
  /** 일자리 마켓 `jr`/`jc` */
  jobRegionSlug?: string;
  jobIndustrySlug?: string;
  /** 마켓 bootstrap 첫 페이지 — `feedKey`가 현재 필터와 같을 때만 적용 */
  initialTradeFeed?: {
    posts: PostWithMeta[];
    hasMore: boolean;
    feedKey: string;
    favoriteMap?: Record<string, boolean>;
  } | null;
}

export function PostListByCategory({
  categoryId,
  category,
  sort = "latest",
  filterCategoryIds,
  tradeFeedServerResolution = false,
  tradeTopicParam = "",
  jobsListingKind,
  jobEmploymentType,
  todayAvailable = false,
  jobRegionSlug,
  jobIndustrySlug,
  initialTradeFeed = null,
}: PostListByCategoryProps) {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tradeStateRaw = searchParams.get("tradeState")?.trim() ?? "";
  const tradeState = parseMarketplacePublicTradeState(tradeStateRaw);
  const locationScope = useMemo(
    () => parseTradeLocationScopeFromSearchParams(searchParams),
    [searchParams]
  );
  /**
   * Category surface owns the same UNSET hydrate as HOME (`HomeProductList`) — deep links /
   * refresh without `location` must resolve (guest·no master → ALL, master → CITY) instead of
   * waiting forever. Shared flight dedupes when both lists mount.
   */
  const { failed: locationHydrateFailed, retry: retryLocationHydrate } =
    useTradeMarketplaceLocationHydrate();
  const locationInvalid = locationScope.mode === "invalid";
  const locationUnset = locationScope.mode === "unset";
  const locExtras = marketplaceFeedLocationExtras(locationScope);
  const lguCityId = locExtras.lguCityId;
  const radiusKm = locExtras.radiusKm;
  const locationAll = locExtras.locationAll === true;
  const q = sanitizeMarketplaceQueryText(searchParams.get("q")) ?? null;
  /** 목록 계약 §4 안내 줄 문구용 검색어 */
  const listSectionQuery = q ?? "";
  const resolvedComposition = useMemo(
    () => (category ? resolveTradeCompositionForCategory(category) : null),
    [category]
  );
  const compositionFilters = useMemo(() => {
    const raw = parseCompositionFilterSearchParams(new URLSearchParams(searchParams.toString()));
    if (!resolvedComposition) return {} as CompositionFilterSelection;
    /** 거래 F FT-1·L-6: 판매 의도 자동 기본값 없음 — 고른 값만 */
    return sanitizeCompositionFilterSelection(raw, resolvedComposition);
  }, [searchParams, resolvedComposition]);
  const effectiveIds = useMemo(() => {
    if (tradeFeedServerResolution) return [categoryId];
    if (filterCategoryIds && filterCategoryIds.length > 0) return filterCategoryIds;
    return [categoryId];
  }, [categoryId, filterCategoryIds, tradeFeedServerResolution]);

  const feedExtras = useMemo(
    () => ({
      jobEmploymentType: jobEmploymentType?.trim() || undefined,
      todayAvailable: todayAvailable === true,
      jobRegionSlug: jobRegionSlug?.trim() || undefined,
      jobIndustrySlug: jobIndustrySlug?.trim() || undefined,
      tradeState,
      lguCityId,
      radiusKm,
      locationAll,
      compositionFilters,
      q,
    }),
    [
      jobEmploymentType,
      todayAvailable,
      jobRegionSlug,
      jobIndustrySlug,
      tradeState,
      lguCityId,
      radiusKm,
      locationAll,
      compositionFilters,
      q,
    ]
  );

  const priceMinRaw = searchParams.get("priceMin");
  const priceMaxRaw = searchParams.get("priceMax");
  const priceMinNum = priceMinRaw && priceMinRaw.trim() !== "" ? Number(priceMinRaw) : null;
  const priceMaxNum = priceMaxRaw && priceMaxRaw.trim() !== "" ? Number(priceMaxRaw) : null;
  const homeSort: GetPostsForHomeOptions["sort"] =
    sort === "popular" ? "popular" : sort === "near" ? "distance" : "latest";

  const selectedRootIds = useMemo(() => {
    const raw = searchParams.get("categoryIds");
    if (raw && raw.trim()) {
      return raw
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
    }
    return [categoryId];
  }, [searchParams, categoryId]);

  const tradeTopicByParent = useMemo(() => {
    const raw = searchParams.getAll("topicByRoot").join(",");
    const map: Record<string, string> = {};
    if (raw.trim()) {
      for (const part of raw.split(",")) {
        const p = part.trim();
        if (!p) continue;
        const idx = p.indexOf(":");
        if (idx <= 0) continue;
        const rid = p.slice(0, idx).trim();
        const t = p.slice(idx + 1).trim();
        if (!rid || !t) continue;
        map[rid] = t;
      }
    }
    // backward compatible: `topic` is primary-root topic
    if (tradeTopicParam.trim()) {
      const pid = categoryId;
      if (!map[pid]) map[pid] = tradeTopicParam.trim();
    }
    // only keep selected roots
    const set = new Set(selectedRootIds);
    for (const k of Object.keys(map)) {
      if (!set.has(k)) delete map[k];
    }
    return map;
  }, [searchParams, tradeTopicParam, categoryId, selectedRootIds]);

  const homePostListOptions = useMemo<GetPostsForHomeOptions>(
    () => ({
      sort: homeSort,
      type: null,
      tradeState,
      lguCityId,
      radiusKm,
      locationAll,
      q,
      priceMin: Number.isFinite(priceMinNum as number) ? (priceMinNum as number) : null,
      priceMax: Number.isFinite(priceMaxNum as number) ? (priceMaxNum as number) : null,
      compositionFilters,
      tradeMarketParentIds: selectedRootIds,
      tradeTopicByParent: Object.keys(tradeTopicByParent).length > 0 ? tradeTopicByParent : null,
    }),
    [
      homeSort,
      tradeState,
      lguCityId,
      radiusKm,
      locationAll,
      q,
      priceMinNum,
      priceMaxNum,
      compositionFilters,
      selectedRootIds,
      tradeTopicByParent,
    ]
  );

  /**
   * `getPostsByTradeCategoryIds` · `readFreshTradeFeedClientCache` · `primeTradeFeedCache` 가 동일 키를 쓰도록
   * 옵션을 한 곳에서 조립한다. (마켓 부모 + 일반 탭: `topic:""`·`jk` 생략 — 기존 분기와 동일)
   */
  const buildTradeFeedRequestOptions = useCallback(
    (pageNum: number): GetPostsByCategoryOptions => {
      const page = Math.max(1, pageNum);
      const extras = {
        jobEmploymentType: feedExtras.jobEmploymentType,
        todayAvailable: feedExtras.todayAvailable,
        jobRegionSlug: feedExtras.jobRegionSlug,
        jobIndustrySlug: feedExtras.jobIndustrySlug,
        tradeState: feedExtras.tradeState,
        lguCityId: feedExtras.lguCityId,
        radiusKm: feedExtras.radiusKm,
        locationAll: feedExtras.locationAll,
        compositionFilters: feedExtras.compositionFilters,
        q: feedExtras.q,
      };
      if (!tradeFeedServerResolution) {
        return { page, sort, jobsListingKind, ...extras };
      }
      const useUnfilteredMarketParentFeed =
        jobsListingKind !== "hire" && jobsListingKind !== "work" && !tradeTopicParam.trim();
      if (useUnfilteredMarketParentFeed) {
        return {
          page,
          sort,
          tradeMarketParent: categoryId,
          topic: "",
          ...extras,
        };
      }
      return {
        page,
        sort,
        jobsListingKind,
        tradeMarketParent: categoryId,
        topic: tradeTopicParam,
        ...extras,
      };
    },
    [
      tradeFeedServerResolution,
      categoryId,
      sort,
      jobsListingKind,
      tradeTopicParam,
      feedExtras,
    ]
  );

  const feedKey = useMemo(
    () =>
      tradeFeedServerResolution
        ? computeTradeFeedKeyForMarketParent(
            categoryId,
            tradeTopicParam,
            sort,
            jobsListingKind,
            feedExtras
          )
        : computeTradeFeedKey(effectiveIds, sort, jobsListingKind, feedExtras),
    [
      tradeFeedServerResolution,
      categoryId,
      tradeTopicParam,
      effectiveIds,
      sort,
      jobsListingKind,
      feedExtras,
    ]
  );

  /** Same canonical identity as HomeProductList + detail click selection capture. */
  const listPresentationIdentity = useMemo(
    () =>
      marketplaceBrowseStateIdentityKey(
        parseMarketplaceBrowseStateFromSearchParams(new URLSearchParams(searchParams.toString()))
      ),
    [searchParams]
  );

  const retainedPresentation = peekTradeListPresentationSessionForIdentity(listPresentationIdentity);
  const retainedBoot =
    retainedPresentation && retainedPresentation.posts.length > 0 ? retainedPresentation : null;

  const initialCachedFeed = useMemo(() => {
    if (!categoryId) return null;
    const ids = tradeFeedServerResolution ? [] : effectiveIds;
    return readFreshTradeFeedClientCache(ids, buildTradeFeedRequestOptions(1));
  }, [categoryId, tradeFeedServerResolution, effectiveIds, buildTradeFeedRequestOptions]);

  /**
   * CONTRACT (C): mount seed — client cache OR matching `initialTradeFeed` only.
   * feedKey mismatch / other category bootstrap must not seed (stale flash 금지).
   */
  // DIBAY MARKET unified filter: trade-feed seed would violate "ONE RESULT PIPELINE"
  // (이 컴포넌트는 home-pipeline 결과만 표시하도록 초기 seed를 강제 차단).
  const mountSeedFeed = null;

  // `mountSeedFeed` is always null: optional chaining would confuse TS into `never`.
  const [posts, setPosts] = useState<PostWithMeta[]>(() => retainedBoot?.posts ?? []);
  const [favoriteMap, setFavoriteMap] = useState<Record<string, boolean>>(
    () => retainedBoot?.favoriteMap ?? {}
  );
  /** P-2: 내가 신고한 글은 행 자리를 유지한 채 내용만 가린다(목록 계약 — 행 제거 금지) */
  const [loading, setLoading] = useState(() => !(retainedBoot && retainedBoot.posts.length > 0));
  const [loadingMore, setLoadingMore] = useState(false);
  /** 마지막 1페이지 요청 실패 — 빈 목록 문구와 구분 */
  const [loadFailed, setLoadFailed] = useState(false);
  const [hasMore, setHasMore] = useState(() => retainedBoot?.serverHasMore ?? false);
  const [page, setPage] = useState(() => retainedBoot?.serverPage ?? 1);
  /** 다음 서버 페이지 키(`nextCursor`) — 없으면 서버가 page 번호로 읽는다(복원된 목록 등) */
  const nextCursorRef = useRef<string | null>(null);
  const retainedRestoredRef = useRef(Boolean(retainedBoot && retainedBoot.posts.length > 0));
  /** `feedKey` 변경 시 늦게 도착한 목록 응답이 상태를 덮어쓰지 않게 함 (`docs/trade-market-feed-contract.md`) */
  const listFeedEpochRef = useRef(0);
  /** 글 등록 직후 RSC bootstrap 이 클라 fetch 보다 느리면 stale 로 덮는 것 방지 */
  const allowRscBootstrapFeedRef = useRef(true);
  /**
   * Mount/effect 가 이미 이 feedKey 목록을 시드·적용했으면 setPosts 중복 전이 생략
   * (cache / matching bootstrap only).
   */
  const appliedListFeedKeyRef = useRef<string | null>(null);
  const listRootRef = useRef<HTMLUListElement | null>(null);
  const firstCardPaintStartRef = useRef(0);
  const firstCardPaintFeedKeyRef = useRef("");
  const routePrefetchAtRef = useRef<Record<string, number>>({});
  const favoriteFetchEpochRef = useRef(0);
  /** 의존성에 객체 참조를 넣지 않아 부모 리렌더만으로 피드 epoch·네트워크 중복 방지 */
  const initialTradeFeedRef = useRef(initialTradeFeed);
  initialTradeFeedRef.current = initialTradeFeed;

  const resolveFavoriteMapAsync = useCallback(
    (targetPosts: PostWithMeta[], pageNum: number, epoch: number) => {
      if (targetPosts.length === 0) {
        if (pageNum === 1 && epoch === listFeedEpochRef.current) {
          setFavoriteMap({});
        }
        return;
      }
      const jobEpoch = ++favoriteFetchEpochRef.current;
      void (async () => {
        const map = await getFavoriteStatusForPosts(targetPosts.map((p) => p.id));
        if (jobEpoch !== favoriteFetchEpochRef.current) return;
        if (epoch !== listFeedEpochRef.current) return;
        if (pageNum === 1) {
          setFavoriteMap(map);
        } else {
          setFavoriteMap((prev) => ({ ...prev, ...map }));
        }
      })();
    },
    []
  );

  const postsRef = useRef(posts);
  postsRef.current = posts;

  const loadRef = useRef<
    ((pageNum?: number, opts?: { background?: boolean; bypassClientCache?: boolean }) => Promise<DibayPtrOutcome>) | null
  >(null);
  const load = useCallback(
    async (
      pageNum: number = 1,
      opts?: {
        append?: boolean;
        forceFreshRankedWindow?: boolean;
        /**
         * PTR — 표시 중 목록이 있으면 `loading` 을 토글하지 않음(스크롤 복원 재발화 방지, D4)
         * 실패 시 표시 중 목록 유지(D2).
         */
        background?: boolean;
        /** 클라이언트·HTTP 캐시를 거치지 않고 서버에서 받는다 */
        bypassClientCache?: boolean;
      }
    ): Promise<DibayPtrOutcome> => {
      if (!categoryId) {
        setLoading((prev) => (prev ? false : prev));
        allowRscBootstrapFeedRef.current = true;
        return "cancelled";
      }
      if (locationUnset) {
        setLoading(true);
        return "cancelled";
      }
      const append = opts?.append === true && pageNum > 1;
      const epochAtStart = listFeedEpochRef.current;
      const backgroundRefresh = opts?.background === true && postsRef.current.length > 0;
      if (!append && !backgroundRefresh) {
        setLoading((prev) => (prev ? prev : true));
      }
      try {
        const next = await getPostsForHome({
          ...(homePostListOptions as GetPostsForHomeOptions),
          page: pageNum,
          cursor: pageNum > 1 ? nextCursorRef.current : null,
          forceFreshRankedWindow: opts?.forceFreshRankedWindow,
          bypassClientCache: opts?.bypassClientCache,
        });
        if (epochAtStart !== listFeedEpochRef.current) return "cancelled";
        if (next.failed) {
          /* 실패를 빈 목록으로 표시하지 않음 (PTR D2) — append 실패는 기존 목록·hasMore 유지 */
          if (!append && !backgroundRefresh) setLoadFailed(true);
          return "error";
        }
        setLoadFailed(false);
        nextCursorRef.current = next.nextCursor ?? null;
        if (pageNum === 1) {
          setPage(1);
          setPosts(next.posts);
          setFavoriteMap(next.favoriteMap ?? {});
        } else {
          setPosts((prev) => {
            const seen = new Set(prev.map((p) => p.id));
            return [...prev, ...next.posts.filter((p) => p.id && !seen.has(p.id))];
          });
          setFavoriteMap((prev) => ({ ...prev, ...(next.favoriteMap ?? {}) }));
        }
        setHasMore(next.hasMore);
        /**
         * 기기 저장 캐시로 그린 1쪽 — 그 사이 새 글·바뀐 순서를 서버에서 다시 받아 맞춘다
         * (2026-10-28 실기: 앱을 다시 켜도 「중고차 + Toyota」에 새 글이 당겨서 새로고침 전까지 빠짐).
         */
        if (pageNum === 1 && next.fromDeviceCache) {
          queueMicrotask(() => void loadRef.current?.(1, { background: true, bypassClientCache: true }));
        }
        return "success";
      } finally {
        if (epochAtStart === listFeedEpochRef.current && !append && !backgroundRefresh) {
          setLoading(false);
        }
        allowRscBootstrapFeedRef.current = true;
      }
    },
    [
      categoryId,
      homePostListOptions,
      locationUnset,
    ]
  );
  useLayoutEffect(() => {
    loadRef.current = load;
  }, [load]);

  const pullRefreshRouteKey = useMemo(() => {
    const marketSurfacePath = category ? tradeMarketPath(category) : pathname;
    return resolveTradeMarketPullRefreshRouteKey(marketSurfacePath, searchParams);
  }, [category, pathname, searchParams]);

  useEffect(() => {
    const q = searchParams.toString();
    rememberTradeListReturnHref(q ? `${pathname}?${q}` : pathname);
  }, [pathname, searchParams]);

  const marketScrollRouteKey = useMemo(
    () => buildTradeMarketListScrollRouteKey(pathname || "/market", searchParams.toString()),
    [pathname, searchParams]
  );
  useTradeMarketSelectedListingReturn(marketScrollRouteKey, !loading && posts.length > 0);

  /**
   * 피드 배너 새로 섞기 — 당겨 새로고침 = 이 카테고리 화면 세션 id 새로 만들고 다시 읽게 함
   * (광고 어드민 통합 설계 §6 · 정보공유와 같은 규칙: 앱 열기·당겨 새로고침마다 무작위).
   */
  const [tradeCategoryAdShuffleEpoch, setTradeCategoryAdShuffleEpoch] = useState(0);

  const onPullRefresh = useCallback(async (): Promise<DibayPtrOutcome> => {
    invalidateHomePostsCache({ notifyListReload: false });
    renewFeedAdSessionId(`trade:category:${categoryId}`);
    setTradeCategoryAdShuffleEpoch((n) => n + 1);
    allowRscBootstrapFeedRef.current = false;
    listFeedEpochRef.current += 1;
    favoriteFetchEpochRef.current += 1;
    /* page 1 리셋은 성공 커밋 시 load 내부에서 — 실패 시 기존 페이지 유지 */
    return load(1, { forceFreshRankedWindow: true, background: true });
  }, [load, categoryId]);

  const tradePullRefreshRegister =
    pullRefreshRouteKey != null ? (
      <TradeMarketPullRefreshRegister routeKey={pullRefreshRouteKey} onRefresh={onPullRefresh} />
    ) : null;

  /**
   * 마켓 카테고리 리스트→상세: 상단 10건 `/post/:id` prefetch (제거·약화 시 회귀).
   * `.cursor/rules/trade-post-detail-chat-hot-path.mdc`
   */
  const routePrefetchTopIdsKey = useMemo(
    () =>
      posts
        .slice(0, 10)
        .map((p) => String(p.id ?? "").trim())
        .filter(Boolean)
        .join("|"),
    [posts]
  );

  useEffect(() => {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    const row = postsRef.current;
    if (row.length === 0) return;
    const now = Date.now();
    for (const post of row.slice(0, 10)) {
      const postId = (post.id ?? "").trim();
      if (!postId) continue;
      const href = `/post/${encodeURIComponent(postId)}`;
      const last = routePrefetchAtRef.current[href] ?? 0;
      if (now - last < 15_000) continue;
      routePrefetchAtRef.current[href] = now;
      capRecordByOldestTimestamps(routePrefetchAtRef.current, ROUTE_PREFETCH_TS_MAX_KEYS);
      void router.prefetch(href);
    }
  }, [routePrefetchTopIdsKey, router]);

  useLayoutEffect(() => {
    let cancelled = false;
    listFeedEpochRef.current += 1;
    const epoch = listFeedEpochRef.current;

    const retained = peekTradeListPresentationSessionForIdentity(listPresentationIdentity);
    if (retained && retained.posts.length > 0) {
      // Retained presentation first — no page1 flash / missing deep product.
      /** 거래 C L-1: 커서도 복원해 이어 읽기가 순번 방식으로 바뀌지 않게 한다 */
      nextCursorRef.current = retained.serverNextCursor ?? null;
      setPage(retained.serverPage);
      setHasMore(retained.serverHasMore);
      setPosts(retained.posts);
      setFavoriteMap(retained.favoriteMap ?? {});
      setLoading(false);
      appliedListFeedKeyRef.current = feedKey;
      retainedRestoredRef.current = true;
      /**
       * LIST-01 (홈 목록과 같음): 기억해 둔 목록을 다시 쓸 때 그 사이 숨김·판매완료·찜 변경을 서버와 맞춘다
       * (2026-10-28 실기: 판매완료한 글이 주제 목록에서 판매중처럼 맨 앞에 남음).
       */
      const ids = retained.posts.map((p) => p.id);
      void fetchTradeListingVisibility(ids).then((res) => {
        if (!res || cancelled || epoch !== listFeedEpochRef.current) return;
        setPosts((prev) => reconcileTradeRowsWithVisibility(prev, res.rows, res.checkedIds));
        setFavoriteMap((prev) => mergeFavoriteMapWithServer(prev, res.checkedIds, res.favoritedIds));
      });
      return () => {
        cancelled = true;
      };
    }

    setPage(1);
    nextCursorRef.current = null;
    retainedRestoredRef.current = false;

    const applyBootstrapOrCacheSync = (): boolean => {
      if (cancelled || epoch !== listFeedEpochRef.current) return true;
      // unified filter: trade-feed cache/seed would break "ONE RESULT PIPELINE"
      return false;

      const bootstrap = initialTradeFeedRef.current;
      if (allowRscBootstrapFeedRef.current && bootstrap?.feedKey === feedKey) {
        const ids = tradeFeedServerResolution ? [] : effectiveIds;
        primeTradeFeedCache(ids, buildTradeFeedRequestOptions(1), {
          posts: bootstrap!.posts,
          hasMore: bootstrap!.hasMore,
          ...(bootstrap!.favoriteMap !== undefined ? { favoriteMap: bootstrap!.favoriteMap } : {}),
        });
        const alreadyApplied = appliedListFeedKeyRef.current === feedKey;
        if (!alreadyApplied) {
          setPosts(bootstrap!.posts);
          setHasMore(bootstrap!.hasMore);
          setFavoriteMap(bootstrap!.favoriteMap ?? {});
          setLoading(false);
          appliedListFeedKeyRef.current = feedKey;
        }
        if (bootstrap!.favoriteMap === undefined) {
          resolveFavoriteMapAsync(bootstrap!.posts, 1, epoch);
        }
        return true;
      }

      const peekIds = tradeFeedServerResolution ? [] : effectiveIds;
      const cached = readFreshTradeFeedClientCache(peekIds, buildTradeFeedRequestOptions(1));
      if (cached) {
        const alreadyApplied = appliedListFeedKeyRef.current === feedKey;
        if (!alreadyApplied) {
          setPosts(cached!.posts);
          setHasMore(cached!.hasMore);
          setFavoriteMap(cached!.favoriteMap ?? {});
          setLoading(false);
          appliedListFeedKeyRef.current = feedKey;
        }
        return true;
      }

      return false;
    };

    if (locationUnset) {
      setLoading(true);
      setPosts([]);
      return () => {
        cancelled = true;
      };
    }

    if (applyBootstrapOrCacheSync()) {
      return () => {
        cancelled = true;
      };
    }

    appliedListFeedKeyRef.current = null;
    setLoading(true);
    setPosts([]);
    setHasMore(false);
    setFavoriteMap({});

    queueMicrotask(() => {
      if (cancelled || epoch !== listFeedEpochRef.current) return;
      void load(1);
    });

    return () => {
      cancelled = true;
    };
  }, [
    feedKey,
    listPresentationIdentity,
    initialTradeFeed?.feedKey,
    load,
    resolveFavoriteMapAsync,
    buildTradeFeedRequestOptions,
    tradeFeedServerResolution,
    effectiveIds,
    categoryId,
    locationUnset,
  ]);

  useLayoutEffect(() => {
    if (posts.length === 0) return;
    if (loading) return;
    commitTradeListPresentationSession({
      identity: listPresentationIdentity,
      posts,
      favoriteMap,
      visibleCount: posts.length,
      serverPage: page,
      serverHasMore: hasMore,
      serverNextCursor: nextCursorRef.current,
    });
  }, [listPresentationIdentity, posts, favoriteMap, page, hasMore, loading]);

  /** 글쓰기 완료 등 — 캐시 무효화 후 동일 피드에 머물러도 네트워크로 최신 목록 */
  useEffect(() => {
    const onBust = () => {
      allowRscBootstrapFeedRef.current = false;
      listFeedEpochRef.current += 1;
      favoriteFetchEpochRef.current += 1;
      void load(1);
    };
    window.addEventListener(TRADE_POST_LIST_CACHE_INVALIDATED, onBust);
    return () => window.removeEventListener(TRADE_POST_LIST_CACHE_INVALIDATED, onBust);
  }, [load]);

  useLayoutEffect(() => {
    firstCardPaintFeedKeyRef.current = feedKey;
    firstCardPaintStartRef.current = performance.now();
  }, [feedKey]);

  useEffect(() => {
    if (loading || posts.length === 0) return;
    if (firstCardPaintFeedKeyRef.current !== feedKey) return;
    const root = listRootRef.current;
    if (!root) return;
    const firstCard = root.querySelector('a[href^="/post/"], article, li');
    if (!firstCard) return;
    const startedAt = firstCardPaintStartRef.current;
    if (!Number.isFinite(startedAt) || startedAt <= 0) return;
    queueMicrotask(() => {
      if (typeof requestAnimationFrame !== "function") return;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          recordTradeListMetric("trade_list_swipe_first_card_paint_ms", performance.now() - startedAt);
          firstCardPaintStartRef.current = 0;
        });
      });
    });
  }, [feedKey, loading, posts.length]);

  useEffect(() => {
    const onFav = (e: Event) => {
      const d = (e as CustomEvent<{ postId?: string; isFavorite?: boolean; favoriteCount?: number }>).detail;
      if (!d?.postId || typeof d.isFavorite !== "boolean") return;
      const postId = d.postId;
      const fav = d.isFavorite;
      setFavoriteMap((prev) => {
        const next: Record<string, boolean> = { ...prev };
        next[postId] = fav;
        return next;
      });
      /** 거래 H F-1: 토글 응답의 찜 수로 카드 「관심 N」을 바로 바꾼다(행은 새 객체 — 행 비교가 favorite_count 를 본다) */
      const count = d.favoriteCount;
      if (typeof count === "number" && Number.isFinite(count)) {
        setPosts((prev) =>
          prev.some((p) => p.id === postId && p.favorite_count !== count)
            ? prev.map((p) => (p.id === postId ? { ...p, favorite_count: count } : p))
            : prev
        );
      }
    };
    window.addEventListener(POST_FAVORITE_CHANGED_EVENT, onFav);
    return () => window.removeEventListener(POST_FAVORITE_CHANGED_EVENT, onFav);
  }, []);

  const loadMore = useCallback(async () => {
    if (loading || loadingMore || !hasMore) return;
    const next = page + 1;
    setPage(next);
    setLoadingMore(true);
    const startedAt = Date.now();
    try {
      const r = await load(next, { append: true });
      /* append 실패·취소 — 다음 시도가 같은 페이지를 다시 요청하도록 복구 */
      if (r !== "success") setPage((p) => (p === next ? next - 1 : p));
    } finally {
      await awaitTradeListLoadMoreMinDelay(startedAt);
      setLoadingMore(false);
    }
  }, [hasMore, load, loading, loadingMore, page]);

  const handleFavoriteChange = useCallback((postId: string, isFavorite: boolean) => {
    setFavoriteMap((prev) => ({ ...prev, [postId]: isFavorite }));
  }, []);

  const handleMenuAction = useCallback((postId: string, action: PostListMenuAction) => {
    if (action === "delete_own") {
      setPosts((prev) => prev.filter((p) => p.id !== postId));
      setFavoriteMap((prev) => {
        const next = { ...prev };
        delete next[postId];
        return next;
      });
    }
  }, []);

  /** 설계 §1-3: 관리자·판매자 숨김·삭제 방송 → 열어 둔 목록에서 바로 뺀다 */
  useTradeListingVisibilityRemoval((postId) => handleMenuAction(postId, "delete_own"));

  /** 설계 §1-3: 앱·탭 복귀마다 보이는 글의 숨김·삭제·판매 상태를 서버와 맞춘다(홈 목록과 같음) */
  const reconcileOnReturn = useCallback(() => {
    const ids = postsRef.current.map((p) => p.id);
    if (ids.length === 0) return;
    const epoch = listFeedEpochRef.current;
    void fetchTradeListingVisibility(ids).then((res) => {
      if (!res || epoch !== listFeedEpochRef.current) return;
      setPosts((prev) => reconcileTradeRowsWithVisibility(prev, res.rows, res.checkedIds));
      setFavoriteMap((prev) => mergeFavoriteMapWithServer(prev, res.checkedIds, res.favoritedIds));
    });
  }, []);
  useRefetchOnPageShowRestore(reconcileOnReturn, {
    enableVisibilityRefetch: true,
    visibilityDebounceMs: 450,
    enableWindowFocusRefetch: true,
    windowFocusDebounceMs: 400,
  });

  /** Feed Banner — always call (HomeProductList parity). Do not place below early returns. */
  const tradeCategorySurfaceKey = `trade:category:${categoryId}`;
  const tradeCategoryAdSessionId = useMemo(
    () => getOrCreateFeedAdSessionId(tradeCategorySurfaceKey),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- epoch 는 당겨 새로고침 뒤 저장값을 다시 읽는 신호
    [tradeCategorySurfaceKey, tradeCategoryAdShuffleEpoch]
  );
  /** Feed Banner pool — one fetch per surface (slot selection is local). Community FIX-8 parity. */
  const [feedAdPool, setFeedAdPool] = useState<FeedAdPublicCampaign[] | null>(null);
  /** PV-3 — 서버가 정한 `validUntil` 에 다시 부른다(화면은 기간을 판정하지 않는다). */
  const [feedAdPoolTick, setFeedAdPoolTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const qs = new URLSearchParams({
      domain: "trade",
      placement: "TRADE_CATEGORY",
      pool: "1",
      categoryId,
    });
    const key = `feed-ad-pool:${qs.toString()}`;
    void runSingleFlight(key, async () => {
      const r = await fetch(`/api/feed-ads/active?${qs.toString()}`, {
        credentials: "include",
      });
      return (await r.json()) as { campaigns?: FeedAdPublicCampaign[]; validUntil?: string | null };
    })
      .then((j) => {
        if (cancelled) return;
        setFeedAdPool(Array.isArray(j.campaigns) ? j.campaigns : []);
        const delay = feedAdPoolRefreshDelayMs(j.validUntil);
        if (delay != null) refreshTimer = setTimeout(() => setFeedAdPoolTick((n) => n + 1), delay);
      })
      .catch(() => {
        if (!cancelled) setFeedAdPool([]);
      });
    return () => {
      cancelled = true;
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [categoryId, feedAdPoolTick]);
  const skinKey = category?.icon_key ?? undefined;
  const categorySlug = category?.slug ?? null;
  const fieldComposition = category?.settings?.field_composition ?? null;

  /** Owner 2026-10-28 「샘플 섞기」: 고른 주제의 샘플만, 검색이 아닐 때만 */
  const showcaseItemsRaw = useTradeShowcaseItems(categoryId, !q);
  /** 샘플도 목록 조건(가격·판매완료·품목 옵션)을 따른다 */
  const showcaseSearchKey = searchParams.toString();
  const showcaseItems = useMemo(
    () => filterTradeShowcaseForSearch(showcaseItemsRaw, showcaseSearchKey),
    [showcaseItemsRaw, showcaseSearchKey]
  );
  const showcasePlan = useMemo(() => planTradeShowcaseInterleave(posts, showcaseItems), [posts, showcaseItems]);
  const [showcaseOpen, setShowcaseOpen] = useState<TradeShowcaseItem | null>(null);
  const showcaseRest = useTradeShowcasePaging(showcasePlan.rest);
  /** F3: 광고 줄은 실제 그리는 순서(남은 샘플·구분 줄·글·끼운 샘플)의 칸 위치로 정한다 — 줄 중간 빈칸 없음 */
  const tradeCategoryGridColumnCount = useGridColumnCount(listRootRef, TRADE_FEED_MOBILE_COLUMN_COUNT);
  const tradeCategoryAdPlan = useMemo(
    () =>
      planTradeGridFeedAds(
        posts.map((post, index) => ({
          cellsBefore: !hasMore && post.id === showcasePlan.firstSoldId ? showcaseRest.shown.length : 0,
          dividerBefore: shouldShowTradeListSectionDivider(posts[index - 1]?.list_section, post.list_section, index),
          cellsAfter: showcasePlan.afterPostId.has(post.id) ? 1 : 0,
        })),
        feedAdSlotSeed({
          surfaceKey: tradeCategorySurfaceKey,
          feedSessionId: tradeCategoryAdSessionId,
        }),
        tradeCategoryGridColumnCount,
        // v6 FAIL 4: 목록 끝 샘플까지 칸을 센다(실제 글 뒤 샘플이 줄을 끝내면 그 자리에 광고)
        !hasMore && !showcasePlan.firstSoldId ? showcaseRest.shown.length : 0
      ),
    [
      posts,
      hasMore,
      showcasePlan,
      showcaseRest.shown.length,
      tradeCategorySurfaceKey,
      tradeCategoryAdSessionId,
      tradeCategoryGridColumnCount,
    ]
  );

  // JSX 분기 return — hooks must stay above this marker (verify:post-list-by-category-hooks-contract)

  if (locationInvalid) {
    return (
      <>
        {tradePullRefreshRegister}
        <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <p className="text-[14px] text-sam-muted">{t("trade_location_invalid")}</p>
          <button
            type="button"
            className="text-[14px] font-medium text-signature"
            onClick={() => {
              router.replace(
                buildTradeLocationHref(pathname, searchParams.toString(), { mode: "all" }),
                { scroll: false }
              );
            }}
          >
            {t("trade_location_view_all")}
          </button>
        </div>
      </>
    );
  }

  if (locationUnset && locationHydrateFailed && posts.length === 0) {
    return (
      <>
        {tradePullRefreshRegister}
        <TradeListErrorState onRetry={retryLocationHydrate} />
      </>
    );
  }

  if (loading && posts.length === 0) {
    return (
      <>
        {tradePullRefreshRegister}
        <div className="flex min-h-[min(36vh,320px)] items-center justify-center py-8" aria-busy="true">
          <DibaySpinner size="lg" />
        </div>
      </>
    );
  }

  if (posts.length === 0 && loadFailed) {
    return (
      <>
        {tradePullRefreshRegister}
        <TradeListErrorState
          onRetry={() => {
            listFeedEpochRef.current += 1;
            void load(1);
          }}
        />
      </>
    );
  }

  if (posts.length === 0) {
    const cityLabel =
      locationScope.mode === "city"
        ? peekTradeLguDisplayLabel(locationScope.canonicalId)
        : null;
    if (cityLabel) {
      return (
        <>
          {tradePullRefreshRegister}
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <p className="text-[14px] text-sam-muted">
              {t("trade_location_empty", { city: cityLabel })}
            </p>
            <button
              type="button"
              className="text-[14px] font-medium text-signature"
              onClick={() => {
                router.replace(
                  buildTradeLocationHref(pathname, searchParams.toString(), { mode: "all" }),
                  { scroll: false }
                );
              }}
            >
              {t("trade_location_view_all")}
            </button>
          </div>
          {/* 이 지역에 실제 글이 없어도 그 주제 샘플은 보인다(홈 목록과 같음 · 검색 중이면 훅이 빈 목록) */}
          <TradeShowcaseGrid items={showcaseItems} onOpen={setShowcaseOpen} />
          <TradeShowcaseSheet item={showcaseOpen} onClose={() => setShowcaseOpen(null)} />
        </>
      );
    }
    return (
      <>
        {tradePullRefreshRegister}
        {q?.trim() ? (
          <CategoryEmptyState message={t("global_search_empty_title")} subMessage={t("global_search_empty_hint")} />
        ) : showcaseItems.length > 0 ? (
          /** 실제 글이 없으면 그 주제 샘플이 목록 자리를 채운다 */
          <>
            <TradeShowcaseGrid items={showcaseItems} onOpen={setShowcaseOpen} />
            <TradeShowcaseSheet item={showcaseOpen} onClose={() => setShowcaseOpen(null)} />
          </>
        ) : (
          <CategoryEmptyState action={<TradeSellEmptyAction />} />
        )}
      </>
    );
  }

  /** 피드 배너 1자리 — 글 뒤·샘플 묶음 안 모두 같은 부품 (D-29: 검색어가 있으면 끼우지 않는다) */
  const renderTradeCategoryFeedAd = (slotOrdinal: number) =>
    q?.trim() ? null : (
      <FeedAdBannerCarousel
        domain="trade"
        placement="TRADE_CATEGORY"
        categoryId={categoryId}
        surfaceKey={tradeCategorySurfaceKey}
        feedSessionId={tradeCategoryAdSessionId}
        slotOrdinal={slotOrdinal}
        campaignPool={feedAdPool ?? []}
      />
    );

  return (
    <>
      {tradePullRefreshRegister}
      <ul ref={listRootRef} className={`min-w-0 w-full max-w-full ${TRADE_FEED_LIST_WRAP_CLASS}`}>
        {posts.map((post, index) => (
          <Fragment key={`list-row-${post.id}`}>
          {!hasMore && post.id === showcasePlan.firstSoldId
            ? showcaseRest.shown.map((item, k) => (
                <Fragment key={`showcase-${item.id}`}>
                  <li className="min-w-0">
                    <TradeShowcaseCard item={item} onOpen={setShowcaseOpen} />
                  </li>
                  {tradeCategoryAdPlan.inCellsBeforeByIndex.get(index)?.afterCells === k + 1
                    ? renderTradeCategoryFeedAd(tradeCategoryAdPlan.inCellsBeforeByIndex.get(index)!.slotOrdinal)
                    : null}
                </Fragment>
              ))
            : null}
          {shouldShowTradeListSectionDivider(posts[index - 1]?.list_section, post.list_section, index) ? (
            <TradeListSectionDivider section={post.list_section ?? ""} query={listSectionQuery} atTop={index === 0} />
          ) : null}
          <Fragment key={post.id}>
            <li className="min-w-0">
              <PostCard
                post={post}
                skinKey={skinKey}
                categorySlug={categorySlug}
                fieldComposition={fieldComposition}
                isFavorite={favoriteMap[post.id]}
                onFavoriteChange={handleFavoriteChange}
                onMenuAction={handleMenuAction}
              />
            </li>
            {/* D-29 (2026-11-04): 검색어가 있으면 피드 배너를 끼우지 않는다 */}
            {/* D-29 (2026-11-04): 검색어가 있으면 피드 배너를 끼우지 않는다 */}
            {!q?.trim() && shouldInjectFeedAdAtContentIndex(index, tradeCategoryAdPlan) ? (
              renderTradeCategoryFeedAd(tradeCategoryAdPlan.slotOrdinalByContentIndex.get(index) ?? 0)
            ) : null}
          </Fragment>
          {showcasePlan.afterPostId.get(post.id) ? (
            <li className="min-w-0">
              <TradeShowcaseCard item={showcasePlan.afterPostId.get(post.id)!} onOpen={setShowcaseOpen} />
            </li>
          ) : null}
          {tradeCategoryAdPlan.inCellsAfterByIndex.get(index)
            ? renderTradeCategoryFeedAd(tradeCategoryAdPlan.inCellsAfterByIndex.get(index)!.slotOrdinal)
            : null}
          </Fragment>
        ))}
        {/* 끼우고 남은 샘플 — 실제 글을 끝까지 받은 뒤 같은 그리드에 이어서(판매완료 글이 있으면 그 앞 · 검색 제외) */}
        {!hasMore && !showcasePlan.firstSoldId
          ? showcaseRest.shown.map((item, k) => (
              <Fragment key={`showcase-${item.id}`}>
                <li className="min-w-0">
                  <TradeShowcaseCard item={item} onOpen={setShowcaseOpen} />
                </li>
                {tradeCategoryAdPlan.trailing?.afterCells === k + 1
                  ? renderTradeCategoryFeedAd(tradeCategoryAdPlan.trailing.slotOrdinal)
                  : null}
              </Fragment>
            ))
          : null}
      </ul>
      {/* 거래 C T-1: 하단 탭 clearance 는 목록 묶음 맨 아래(더보기 포함) */}
      <div className={TRADE_FEED_LIST_END_CLEARANCE_CLASS} data-trade-list-end-clearance="1">
        <TradeListLoadMoreFooter
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={() => void loadMore()}
          visibleCount={posts.length}
          totalCount={posts.length}
          showCount={!hasMore}
        />
        {!hasMore && showcaseRest.hasMore ? <TradeShowcaseMoreButton onClick={showcaseRest.more} /> : null}
      </div>
      <TradeShowcaseSheet item={showcaseOpen} onClose={() => setShowcaseOpen(null)} />

    </>
  );
}
