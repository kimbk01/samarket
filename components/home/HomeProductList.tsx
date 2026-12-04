"use client";

import { TRADE_FEED_MOBILE_COLUMN_COUNT, tradeFeedGridColumnsForViewport } from "@/lib/posts/trade-feed-layout-classes";
import { useTradeListingVisibilityRemoval } from "@/lib/trade/listing-visibility/listing-visibility-client";
import { planTradeGridFeedAds } from "@/lib/trade/marketplace/plan-trade-grid-feed-ads";
import { useGridColumnCount } from "@/lib/trade/marketplace/use-grid-column-count";
import {
  TradeListSectionDivider,
  shouldShowTradeListSectionDivider,
} from "@/components/trade/TradeListSectionDivider";
import { CategoryEmptyState } from "@/components/category/CategoryEmptyState";
import { TradeSellEmptyAction } from "@/components/trade/TradeSellCta";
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
import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from "react";
import { useFirstPaintCardCap } from "@/lib/trade/marketplace/use-first-paint-card-cap";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { PostCard } from "@/components/post/PostCard";
import type { PostListMenuAction } from "@/components/post/PostListMenuBottomSheet";
import {
  getPostsForHome,
  invalidateHomePostsCache,
  peekCachedPostsForHome,
  primeHomePostsCache,
  TRADE_POST_LIST_CACHE_INVALIDATED,
  type GetPostsForHomeOptions,
  type GetPostsForHomeResult,
} from "@/lib/posts/getPostsForHome";
import { tradeHomeBootSkipsNetworkLoad } from "@/lib/posts/trade-home-boot-authority";
import type { HomeTradeStateFilter } from "@/lib/posts/getPostsForHome";
import { FEED_LCP_PRIORITY_COUNT } from "@/lib/media/feed-thumbnail-display";
import type { PostWithMeta } from "@/lib/posts/schema";
import { useRefetchOnPageShowRestore } from "@/lib/ui/use-refetch-on-page-show";
import { useRetryOnReconnect } from "@/lib/app-resume/use-retry-on-reconnect";
import { getSyncViewerUserIdForClient } from "@/lib/auth/get-current-user";
import { fillLastConfirmedTradeCityLabel } from "@/lib/trade/location/trade-last-confirmed-city";
import { useShellHydrated } from "@/lib/ui/use-shell-hydrated";
import { buildGuestSeedUnsetPreview, resolveTradeUnsetPreview } from "@/lib/trade/location/trade-unset-preview";

import { POST_FAVORITE_CHANGED_EVENT } from "@/lib/favorites/post-favorite-events";
import {
  bumpAppWidePerf,
  recordAppWidePhaseLastMs,
  tryTrackFirstMenuListFetchStart,
  tryTrackFirstMenuListFetchSuccess,
  tryTrackFirstMenuListRender,
} from "@/lib/runtime/samarket-runtime-debug";
import { isTradeListMetricRecorded, recordTradeListMetricOnce } from "@/lib/runtime/trade-list-entry-debug";
import {
  recordTradeListTotalMs,
  sampleTradeMemoryHeapUsedMb,
} from "@/lib/trade/trade-c2c-perf-metrics";
import {
  TRADE_FEED_LIST_END_CLEARANCE_CLASS,
  TRADE_FEED_LIST_WRAP_CLASS,
} from "@/lib/philife/philife-flat-ui-classes";
import {
  countPendingNewHomeListings,
  patchHomeTradePostsInPlace,
} from "@/lib/trade/marketplace/home-list-freshness";
import {
  fetchTradeListingVisibility,
  mergeFavoriteMapWithServer,
  reconcileTradeRowsWithVisibility,
} from "@/lib/trade/marketplace/trade-list-visibility-reconcile";
import { MarketListPendingGrid } from "@/components/market/MarketListPendingGrid";
import { MARKET_EVENT_HERO_HOST_CLASS } from "@/lib/lounge/lounge-first-fold-classes";
import { TradeListLoadMoreFooter } from "@/components/trade/TradeListLoadMoreFooter";
import {
  buildTradeLocationHref,
  parseTradeLocationScopeFromSearchParams,
  peekTradeLguDisplayLabel,
  rememberTradeLguDisplayLabel,
} from "@/lib/trade/location/trade-location-scope";
import { useTradeMarketplaceLocationHydrate } from "@/lib/trade/location/use-trade-marketplace-location-hydrate";
import { marketplaceLocationFetchGate } from "@/lib/trade/marketplace/client-location-fetch";
import { sanitizeMarketplaceQueryText } from "@/lib/trade/marketplace/query-contract";
import { parseMarketplacePublicTradeState } from "@/lib/trade/marketplace/public-listing-status";
import { requestOpenTradeLocationSheet } from "@/lib/trade/location/trade-location-sheet-event";
import { rememberTradeListReturnHref } from "@/lib/trade/location/trade-list-return-href";
import { buildTradeMarketListScrollRouteKey } from "@/lib/trade/location/trade-market-list-scroll-restore";
import { useTradeMarketSelectedListingReturn } from "@/lib/trade/location/use-trade-market-list-scroll-restore";
import { useTradeChatListClientPagination } from "@/lib/community-messenger/trade-chat-list/use-trade-chat-list-client-pagination";
import { MARKETPLACE_LIST_CLIENT_PAGE_SIZE } from "@/lib/trade/marketplace/marketplace-list-pagination";
import { MARKETPLACE_BROWSE_RESET_EVENT } from "@/lib/trade/marketplace/marketplace-browse-reset-client-effects";
import { TradeMarketPullRefreshRegister } from "@/components/trade/TradeMarketPullRefreshRegister";
import { resolveTradeMarketPullRefreshRouteKey } from "@/lib/trade/trade-market-pull-refresh-surface";
import type { DibayPtrOutcome } from "@/lib/ui/ptr/dibay-ptr-ssot";
import { TradeListErrorState } from "@/components/trade/TradeListErrorState";
import { Fragment } from "react";
import { FeedAdBannerCarousel } from "@/components/ads/FeedAdBannerCarousel";
import { EventPromotionHeroBanner } from "@/components/platform-events/EventPromotionHeroBanner";
import { postHasTradePromotionOverlay } from "@/lib/promotion/trade-promotion-overlay";
import { useFeedAdPool } from "@/lib/ads/use-feed-ad-pool";
import {
  feedAdSlotSeed,
  shouldInjectFeedAdAtContentIndex,
} from "@/lib/ads/feed-ad-slot-policy";
import { getOrCreateFeedAdSessionId, renewFeedAdSessionId } from "@/lib/ads/feed-ad-session";
import { useTradeListCompositionMap } from "@/lib/trade/category-form/use-trade-list-composition-map";
import {
  clearTradeListPresentationSession,
  commitTradeListPresentationSession,
  peekTradeListPresentationSessionForIdentity,
} from "@/lib/trade/marketplace/trade-list-presentation-session";
import {
  marketplaceBrowseStateIdentityKey,
  marketplaceBrowseStateToGetPostsForHomeOptions,
  parseMarketplaceBrowseStateFromSearchParams,
} from "@/lib/trade/marketplace/marketplace-browse-state";


type ListState = "idle" | "loading" | "error" | "empty";
const MIN_SILENT_REFRESH_GAP_MS = 30_000;
function normalizeTradeStateFromQuery(raw: string | null): HomeTradeStateFilter {
  return parseMarketplacePublicTradeState(raw);
}

/** 첫 그리기 줄 수 — 처음 보이는 줄(폰 세로 약 2.5줄 · 태블릿 가로 약 1.5줄) + 1줄 (감사 §8 P5-1) */
const FIRST_PAINT_CARD_ROWS = 3;

/** Background refresh — 동일 row 참조 유지 (전체 list replace 금지). */
function isSameHomeTradePostRow(a: PostWithMeta, b: PostWithMeta): boolean {
  return (
    a.id === b.id &&
    a.title === b.title &&
    a.price === b.price &&
    a.status === b.status &&
    a.thumbnail_url === b.thumbnail_url &&
    a.updated_at === b.updated_at &&
    a.author_nickname === b.author_nickname &&
    a.author_avatar_url === b.author_avatar_url &&
    a.favorite_count === b.favorite_count &&
    a.seller_listing_state === b.seller_listing_state &&
    a.view_count === b.view_count &&
    a.reserved_buyer_id === b.reserved_buyer_id &&
    /** 재감사 B-5②: 광고만 끝나거나 멈춘 행도 칩을 갱신(순서·구역 키는 제자리 갱신 규칙 그대로) */
    postHasTradePromotionOverlay(a) === postHasTradePromotionOverlay(b)
  );
}

function patchHomeTradePostsRows(prev: PostWithMeta[], incoming: PostWithMeta[]): PostWithMeta[] {
  if (prev === incoming) return prev;
  if (prev.length === incoming.length && prev.every((row, i) => row === incoming[i])) return prev;
  const prevById = new Map(prev.map((p) => [p.id, p]));
  const out = incoming.map((row) => {
    const old = prevById.get(row.id);
    if (old && isSameHomeTradePostRow(old, row)) return old;
    return row;
  });
  if (out.length === prev.length && out.every((row, i) => row === prev[i])) return prev;
  return out;
}

/**
 * SSR + 클라이언트 첫 렌더에서만 사용 — 메모리/sessionStorage 캐시를 읽지 않음.
 * 그렇지 않으면 서버(캐시 없음) ≠ 클라(캐시 히트) 로 `<ul>` 트리가 달라져 hydration 오류가 난다.
 */
function getHydrationSafeBoot(
  tradeState: HomeTradeStateFilter,
  initialHomeTradeFeed: GetPostsForHomeResult | null | undefined
): GetPostsForHomeResult | null {
  if (tradeState === "latest") {
    return initialHomeTradeFeed ?? null;
  }
  return null;
}

function readClientHomeListBoot(options: GetPostsForHomeOptions): GetPostsForHomeResult | null {
  if (typeof window === "undefined") return null;
  return peekCachedPostsForHome(options);
}

/** 마켓 홈 피드 배너 풀 요청 (자리 = TRADE_HOME) */
const TRADE_HOME_FEED_AD_POOL_QUERY = new URLSearchParams({ domain: "trade", placement: "TRADE_HOME", pool: "1" }).toString();

export function HomeProductList({
  initialHomeTradeFeed,
  /** push 들어오는 패널 — 첫 페인트 전 캐시 병합(스켈레톤 1프레임 방지) */
  clientInstantBoot = false,
  guestDocumentSeed = null,
}: {
  /** 서버(RSC)에서 채운 첫 페이지 — 마운트 시 클라이언트 재요청 생략 */
  initialHomeTradeFeed?: GetPostsForHomeResult | null;
  clientInstantBoot?: boolean;
  /**
   * 손님 문서 시드(로그인 쿠키 없는 문서 요청의 맨 `/market`, 설계 §4) — 동네 확정 전 미리 보기 원천.
   * 클라이언트 목록 캐시에는 넣지 않는다(캐시 키에 보는 사람이 없어 회원이 손님 목록을 읽을 수 있음, 설계 G5).
   */
  guestDocumentSeed?: GetPostsForHomeResult | null;
}) {
  const { t, safeT } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const {
    unresolved: locationUnresolved,
    failed: locationHydrateFailed,
    retry: retryLocationHydrate,
  } = useTradeMarketplaceLocationHydrate();
  const { propsForCategoryId } = useTradeListCompositionMap();
  const tradeState = normalizeTradeStateFromQuery(searchParams.get("tradeState"));
  const q = sanitizeMarketplaceQueryText(searchParams.get("q")) ?? null;
  /** 목록 계약 §4 안내 줄 문구용 검색어 */
  const listSectionQuery = q ?? "";
  const locationScope = useMemo(
    () => parseTradeLocationScopeFromSearchParams(searchParams),
    [searchParams]
  );
  const locationInvalid =
    locationScope.mode === "invalid" && !locationUnresolved;
  const locationUnset = locationScope.mode === "unset";
  const locationAll = locationScope.mode === "all";
  const locGate = marketplaceLocationFetchGate(locationScope);
  const lguCityId = locationScope.mode === "city" ? locationScope.lguId : null;
  const radiusKm = locationScope.mode === "city" ? locationScope.radiusKm : null;
  const [cityEmptyLabel, setCityEmptyLabel] = useState<string | null>(() =>
    locationScope.mode === "city" ? peekTradeLguDisplayLabel(locationScope.canonicalId) : null
  );
  useEffect(() => {
    if (locationScope.mode !== "city") {
      setCityEmptyLabel(null);
      return;
    }
    const peek = peekTradeLguDisplayLabel(locationScope.canonicalId);
    if (peek) {
      setCityEmptyLabel(peek);
      fillLastConfirmedTradeCityLabel(locationScope.canonicalId, peek);
      return;
    }
    let cancelled = false;
    void fetch(
      `/api/trade/national-lgu?id=${encodeURIComponent(locationScope.canonicalId)}`,
      { credentials: "same-origin", cache: "no-store" }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((json: { item?: { displayName?: string } } | null) => {
        if (cancelled) return;
        const name = json?.item?.displayName?.trim() ?? "";
        if (!name) return;
        rememberTradeLguDisplayLabel(locationScope.canonicalId, name);
        fillLastConfirmedTradeCityLabel(locationScope.canonicalId, name);
        setCityEmptyLabel(name);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [locationScope]);

  const browseState = useMemo(
    () => parseMarketplaceBrowseStateFromSearchParams(new URLSearchParams(searchParams.toString())),
    [searchParams]
  );
  const browseIdentityKey = useMemo(
    () => marketplaceBrowseStateIdentityKey(browseState),
    [browseState]
  );
  const homePostListOptions = useMemo<GetPostsForHomeOptions>(
    () => marketplaceBrowseStateToGetPostsForHomeOptions(browseState),
    [browseState]
  );
  /**
   * PR C — 처음 실행 「동네 확인 중」 미리 보기 (설계 resume-network-recovery-2026-12-03 §5-2 D8 · 하드락 CUT LOC-PREVIEW).
   * 동네 없는 `/market` 에서 hydrate 가 확정하기 전, 이 기기에 남긴 마지막 확정 동네(회원 master 동네)의 **기기 저장 목록**만 그린다.
   * 요청 없음(하드락 「unset blocks fetch until hydrate commits」 유지) · 주소·URL 확정은 hydrate 만 · 확정 동네가 다르면 목록을 바꾼다.
   * 클라이언트 즉시 부트(`clientInstantBoot`)일 때만 — 서버 HTML 과 첫 렌더가 달라지지 않게(아래 clientBoot 와 같은 조건).
   */
  /**
   * 서버 본문(손님 문서)에서는 hydration 첫 렌더가 서버와 같아야 한다 — 기기 저장 목록 미리 보기는 hydration 뒤에만.
   * 앱 안 이동·회원(본문이 hydration 뒤 마운트)은 처음부터 true 라 지금과 같다.
   */
  const shellHydrated = useShellHydrated();
  const unsetPreview = useMemo(() => {
    if (!locationUnset) return null;
    /** 손님 문서 시드 — 로그인 뒤(회원 id 확인)에는 쓰지 않는다(설계 G5). hydration 동안은 서버 판정(손님)을 따른다 */
    if (guestDocumentSeed && !(shellHydrated && getSyncViewerUserIdForClient())) {
      const guestPreview = buildGuestSeedUnsetPreview({
        pathname: pathname || "/market",
        search: searchParams.toString(),
        boot: guestDocumentSeed,
      });
      if (guestPreview) return guestPreview;
    }
    return clientInstantBoot && shellHydrated
      ? resolveTradeUnsetPreview({
          pathname: pathname || "/market",
          search: searchParams.toString(),
          currentUserId: getSyncViewerUserIdForClient(),
        })
      : null;
  }, [locationUnset, clientInstantBoot, shellHydrated, guestDocumentSeed, pathname, searchParams]);
  const hydrationSeed =
    locationAll && !locationInvalid && !q
      ? getHydrationSafeBoot(tradeState, initialHomeTradeFeed)
      : null;
  const clientBoot =
    typeof window !== "undefined" &&
    tradeState === "latest" &&
    locGate.canFetch &&
    (clientInstantBoot || !hydrationSeed)
      ? readClientHomeListBoot(homePostListOptions)
      : null;
  const initialBoot = clientBoot ?? hydrationSeed ?? unsetPreview?.boot ?? null;
  const retainedPresentation = (() => {
    const fromHook = peekTradeListPresentationSessionForIdentity(browseIdentityKey);
    if (fromHook && fromHook.posts.length > 0) return fromHook;
    if (typeof window === "undefined") return null;
    try {
      const locKey = marketplaceBrowseStateIdentityKey(
        parseMarketplaceBrowseStateFromSearchParams(new URLSearchParams(window.location.search))
      );
      if (locKey === browseIdentityKey) return null;
      return peekTradeListPresentationSessionForIdentity(locKey);
    } catch {
      return null;
    }
  })();
  const retainedBoot =
    retainedPresentation && retainedPresentation.posts.length > 0 ? retainedPresentation : null;
  const listStateRef = useRef<ListState>("loading");
  const [listState, setListState] = useState<ListState>(() =>
    retainedBoot
      ? retainedBoot.posts.length === 0
        ? "empty"
        : "idle"
      : initialBoot
        ? initialBoot.posts.length === 0
          ? "empty"
          : "idle"
        : "loading"
  );
  listStateRef.current = listState;
  const [posts, setPosts] = useState<PostWithMeta[]>(
    () => retainedBoot?.posts ?? initialBoot?.posts ?? []
  );
  const [favoriteMap, setFavoriteMap] = useState<Record<string, boolean>>(
    () => retainedBoot?.favoriteMap ?? initialBoot?.favoriteMap ?? {}
  );
  /** P-2: 내가 신고한 글은 행 자리를 유지한 채 내용만 가린다(목록 계약 — 행 제거 금지) */
  const [pendingNewCount, setPendingNewCount] = useState(0);
  const lastLoadedAtRef = useRef(0);
  /** 캐시 부트 직후 새 글 확인을 부르기 위한 참조(아래 `refreshSilent` 를 가리킨다) */
  const refreshSilentRef = useRef<(() => Promise<boolean>) | null>(null);
  const latestRequestIdRef = useRef(0);
  const silentRequestIdRef = useRef(0);
  const listMountedRef = useRef(true);
  const postsRef = useRef(posts);
  postsRef.current = posts;
  /** 손님 문서 시드 미리 보기가 보이는 중인지 — 확정 첫 load 에서 「불러오는 중」 깜빡임 막기 */
  const guestSeedPreviewShownRef = useRef(false);
  /** 글 등록 직후 `router.refresh()` 등으로 RSC 시드가 늦게 와도, 클라 `load()` 결과를 덮어쓰지 않게 함 */
  const allowRscHomeListSeedRef = useRef(true);
  /** 시드·세션·메모리 캐시 — 첫 페인트는 한 쪽(MARKETPLACE_LIST_CLIENT_PAGE_SIZE)까지만, 더보기로 펼침 */
  const listMeasureRef = useRef<HTMLUListElement | null>(null);
  const listFeedEpochRef = useRef(0);
  const [listPaginationEpoch, setListPaginationEpoch] = useState(0);
  const serverPageRef = useRef(retainedBoot?.serverPage ?? 1);
  /** 다음 서버 페이지 키(`nextCursor`) — 없으면 서버가 page 번호로 읽는다(복원된 목록 등) */
  const serverNextCursorRef = useRef<string | null>(retainedBoot?.serverNextCursor ?? null);
  const [serverHasMore, setServerHasMore] = useState(() => retainedBoot?.serverHasMore ?? false);
  const [loadingMoreServer, setLoadingMoreServer] = useState(false);
  const loadMoreSeqRef = useRef(0);
  const ptrRefreshInFlightRef = useRef(false);
  const retainedVisibleCountRef = useRef<number | null>(
    retainedBoot && retainedBoot.visibleCount > 0
      ? Math.max(
          retainedBoot.visibleCount,
          retainedBoot.selectedProductId
            ? Math.max(0, retainedBoot.productIds.indexOf(retainedBoot.selectedProductId)) + 1
            : 0,
          MARKETPLACE_LIST_CLIENT_PAGE_SIZE
        )
      : null
  );
  /**
   * 첫 그리기는 보이는 줄 + 1줄만(열 수 × 3줄), 나머지는 첫 그리기가 화면에 나간 뒤 낮은 우선순위로 이어 그린다 —
   * 감사 `docs/audit/lounge-entry-full-audit-2026-12-03.md` §8 P5-1 (실측 2026-12-04 00:32 PHT: 마켓 화면 만들기·붙이기가
   * 그리는 양에 비례, 카드 20장 중 첫 화면에 보이는 카드는 4~6장).
   * 새로 들어올 때만 — 돌아오기(보관 목록·위치 복원)는 한 번에 모두. hydration 첫 그림은 서버 HTML 과 같게 제한 없음.
   */
  const firstPaintCardCap = useFirstPaintCardCap(
    !retainedBoot && retainedVisibleCountRef.current == null,
    () => {
      const cols = tradeFeedGridColumnsForViewport();
      /** 3열 이상 세로 화면(세로 태블릿)은 화면이 길어 4줄 */
      const portrait =
        typeof window !== "undefined" && window.matchMedia?.("(orientation: portrait)").matches === true;
      const cap = cols * (portrait && cols >= 3 ? FIRST_PAINT_CARD_ROWS + 1 : FIRST_PAINT_CARD_ROWS);
      /** 줄일 카드가 없으면 제한하지 않는다(제한을 푸는 다시 그리기 1번 낭비 방지 · 재감사) */
      return posts.length > cap ? cap : 0;
    }
  );
  const browseIdentityPrevRef = useRef<string | null>(null);
  const browseIdentityInitializedRef = useRef(false);
  const silentRefreshIdentityRef = useRef(browseIdentityKey);
  silentRefreshIdentityRef.current = browseIdentityKey;

  const detectBrowseIdentityTransition = useCallback((currentKey: string): boolean => {
    if (!browseIdentityInitializedRef.current) {
      browseIdentityInitializedRef.current = true;
      browseIdentityPrevRef.current = currentKey;
      return false;
    }
    const prev = browseIdentityPrevRef.current;
    if (prev === currentKey) return false;
    browseIdentityPrevRef.current = currentKey;
    return true;
  }, []);

  /**
   * 1페이지 재요청 실패 — 같은 identity 의 표시 중 목록이 있으면 그대로 보여주고(대기 중 `loading` 은 해제),
   * 없거나 identity 전환이면 오류 상태(재시도 버튼).
   */
  const failListKeepingVisible = useCallback((keepVisible: boolean) => {
    if (keepVisible && postsRef.current.length > 0) {
      setListState((s) => (s === "loading" ? "idle" : s));
      return;
    }
    setListState("error");
  }, []);

  /**
   * LIST-01: 세션 복원·조용한 재조회 뒤 표시 중인 글의 현재 상태를 1회 확인 —
   * 숨김·삭제된 글은 빼고 판매 상태는 맞춘다(순서·삽입 불변, CUT H 유지).
   */
  const reconcileVisibleRowsWithServer = useCallback(async () => {
    const ids = postsRef.current.map((p) => p.id);
    if (ids.length === 0) return;
    const identity = silentRefreshIdentityRef.current;
    const res = await fetchTradeListingVisibility(ids);
    if (!res || !listMountedRef.current || silentRefreshIdentityRef.current !== identity) return;
    setPosts((prev) => reconcileTradeRowsWithVisibility(prev, res.rows, res.checkedIds));
    /** 캐시·세션으로 돌아온 목록의 하트도 서버 찜 상태로 맞춘다(2026-10-28 실기: 찜 후 탭 이동 → 빈 하트) */
    setFavoriteMap((prev) => mergeFavoriteMapWithServer(prev, res.checkedIds, res.favoritedIds));
  }, []);

  const load = useCallback(async (opts?: {
    forceFreshRankedWindow?: boolean;
    replaceList?: boolean;
    /** 성공 응답 커밋과 같은 동기 블록에서 실행 — PTR 페이지네이션·세션 리셋 */
    beforeSuccessCommit?: () => void;
    /**
     * 동일 browse identity 재요청(PTR·캐시 무효화)만 true — 실패 시 표시 중 목록 유지.
     * identity 전환·재시도는 false: 이전 조건 목록을 남기지 않고 오류 상태.
     */
    keepVisibleOnFailure?: boolean;
  }): Promise<DibayPtrOutcome> => {
    silentRequestIdRef.current += 1;
    if (locationInvalid) {
      setPosts([]);
      setFavoriteMap({});
      setPendingNewCount(0);
      setListState("empty");
      lastLoadedAtRef.current = Date.now();
      return "success";
    }
    if (locationUnset) {
      setListState("loading");
      return "cancelled";
    }
    const requestId = ++latestRequestIdRef.current;
    const listOpts = homePostListOptions;
    /**
     * `getPostsForHome` 는 signal 없이 호출해야 `home-posts-fetch:${cacheKey}` 단일 비행에 합류한다.
     * signal 분기는 이 단일 비행을 우회해, BottomNav·MarketContent prewarm 과 **이중 fetch**가 났다.
     */
    /**
     * 손님 문서 시드 미리 보기가 보이는 중 확정(같은 「전국」)되면 첫 요청이어도 「불러오는 중」으로 바꾸지 않는다 —
     * 시드는 클라이언트 캐시에 없어 확정 때 이 load 를 타며, 바꾸면 목록 → 흰 로딩 → 목록으로 깜빡인다(재감사 차단 1 ·
     * 하드락 「same city → list refreshes in place」). 기기 저장 미리 보기는 확정 때 캐시 부트로 이 경로를 타지 않는다.
     */
    const keepGuestSeedPreviewVisible = guestSeedPreviewShownRef.current && postsRef.current.length > 0;
    if (lastLoadedAtRef.current === 0 && !keepGuestSeedPreviewVisible) {
      setListState("loading");
    }
    const firstNetworkList = lastLoadedAtRef.current === 0;
    let tradeFetchT0 = 0;
    if (firstNetworkList) {
      tryTrackFirstMenuListFetchStart();
      bumpAppWidePerf("trade_list_fetch_start");
      tradeFetchT0 = performance.now();
    }
    try {
      const res = await getPostsForHome({
        ...listOpts,
        page: 1,
        forceFreshRankedWindow: opts?.forceFreshRankedWindow,
      });
      if (!listMountedRef.current || requestId !== latestRequestIdRef.current) return "cancelled";
      if (res.failed) {
        /* 실패를 빈 목록으로 오인하지 않음 (PTR D2) */
        failListKeepingVisible(opts?.keepVisibleOnFailure === true);
        return "error";
      }
      opts?.beforeSuccessCommit?.();
      serverPageRef.current = 1;
      serverNextCursorRef.current = res.nextCursor ?? null;
      setServerHasMore(res.hasMore);
      const replaceList = opts?.replaceList === true || opts?.forceFreshRankedWindow === true;
      if (replaceList) {
        setPosts(res.posts);
      } else {
        setPosts((prev) => patchHomeTradePostsRows(prev, res.posts));
      }
      setFavoriteMap(res.favoriteMap);
      setPendingNewCount(0);
      lastLoadedAtRef.current = Date.now();
      setListState(res.posts.length === 0 ? "empty" : "idle");
      if (res.fromDeviceCache) {
        /** 기기 저장 캐시로 그린 목록 — 새 글을 바로 확인해 「새 매물 N개」로 알린다(캐시 부트와 같음) */
        lastLoadedAtRef.current = Date.now() - MIN_SILENT_REFRESH_GAP_MS;
        queueMicrotask(() => void refreshSilentRef.current?.());
      }
      if (firstNetworkList) {
        bumpAppWidePerf("trade_list_fetch_success");
        recordAppWidePhaseLastMs("trade_list_fetch_ms", Math.round(performance.now() - tradeFetchT0));
        tryTrackFirstMenuListFetchSuccess();
        bumpAppWidePerf("trade_list_render");
        tryTrackFirstMenuListRender();
        const paintT0 = tradeFetchT0;
        queueMicrotask(() => {
          if (!listMountedRef.current) return;
          if (typeof requestAnimationFrame !== "function") return;
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (!listMountedRef.current) return;
              const totalMs = Math.round(performance.now() - paintT0);
              recordAppWidePhaseLastMs("trade_list_to_paint_ms", totalMs);
              recordTradeListTotalMs(totalMs);
              sampleTradeMemoryHeapUsedMb();
            });
          });
        });
      }
      return "success";
    } catch {
      if (!listMountedRef.current || requestId !== latestRequestIdRef.current) return "cancelled";
      /* 실패 시 빈 목록으로 오인하지 않음 — 직전 성공 데이터 유지 */
      failListKeepingVisible(opts?.keepVisibleOnFailure === true);
      return "error";
    } finally {
      if (requestId === latestRequestIdRef.current) {
        allowRscHomeListSeedRef.current = true;
      }
    }
  }, [failListKeepingVisible, homePostListOptions, locationInvalid, locationUnset]);

  const pullRefreshRouteKey = useMemo(
    () => resolveTradeMarketPullRefreshRouteKey(pathname, searchParams),
    [pathname, searchParams]
  );

  /**
   * 피드 배너 새로 섞기 — 당겨 새로고침이 성공해 목록을 바꿀 때 이 화면 세션 id 를 새로 만들고 다시 읽게 한다
   * (광고 어드민 통합 설계 §6 · 정보공유와 같은 규칙: 앱 열기·당겨 새로고침마다 무작위).
   */
  const [tradeHomeAdShuffleEpoch, setTradeHomeAdShuffleEpoch] = useState(0);
  /** Feed Banner pool — 자리마다 한 번 · 서버 `validUntil` · 당겨서 새로고침 1회 (`useFeedAdPool`) */
  const { pool: feedAdPool, refresh: refreshFeedAdPool } = useFeedAdPool(TRADE_HOME_FEED_AD_POOL_QUERY, null, {
    /** 30분 이상 숨겨졌다 돌아오면 자리·순서 다시 섞기 (당겨서 새로고침과 같은 씨앗 새로 만들기) */
    onLongResume: () => {
      renewFeedAdSessionId("trade:home");
      setTradeHomeAdShuffleEpoch((n) => n + 1);
    },
  });

  const onPullRefresh = useCallback(async (): Promise<DibayPtrOutcome> => {
    /** 동네 확정 전에는 읽을 수 없다(하드락) — 미리 보기 목록을 스피너로 바꾸지 않고 그대로 둔다(재감사 PR C 6) */
    if (locationUnset) return "cancelled";
    invalidateHomePostsCache({ notifyListReload: false });
    allowRscHomeListSeedRef.current = false;
    listFeedEpochRef.current += 1;
    latestRequestIdRef.current += 1;
    ptrRefreshInFlightRef.current = true;
    try {
      /**
       * 페이지네이션·프레젠테이션 세션 리셋은 성공 응답 커밋과 함께만 — 실패 시 기존 목록·더보기 유지.
       */
      return await load({
        forceFreshRankedWindow: true,
        replaceList: true,
        keepVisibleOnFailure: true,
        beforeSuccessCommit: () => {
          setListPaginationEpoch((n) => n + 1);
          setPendingNewCount(0);
          clearTradeListPresentationSession(browseIdentityKey);
          renewFeedAdSessionId("trade:home");
          setTradeHomeAdShuffleEpoch((n) => n + 1);
          // 광고 풀도 다시 받는다 — 어드민에서 새로 켠·재개한 광고가 열린 앱에 나오게 (2026-12-01)
          refreshFeedAdPool();
        },
      });
    } finally {
      ptrRefreshInFlightRef.current = false;
    }
  }, [load, browseIdentityKey, refreshFeedAdPool, locationUnset]);

  const tradePullRefreshRegister =
    pullRefreshRouteKey != null ? (
      <TradeMarketPullRefreshRegister routeKey={pullRefreshRouteKey} onRefresh={onPullRefresh} />
    ) : null;

  /**
   * 거래 C L-1: 서버 페이지·커서 초기화는 아래 useLayoutEffect(세션 복원·조건 전환·캐시 시드·load) 한 곳에서만 한다.
   * 예전에는 별도 passive effect 가 시드 직후 다시 돌아 커서·hasMore 를 지워, 캐시 첫 화면 뒤 「더보기」가 50개에서 멈췄다.
   */

  /**
   * 클라이언트에서만 메모리·sessionStorage 캐시를 병합한다.
   * 첫 렌더는 `hydrationSeed`만 사용해 서버 HTML과 일치시킨다.
   */
  useLayoutEffect(() => {
    if (locationInvalid) {
      silentRequestIdRef.current += 1;
      setPosts([]);
      setFavoriteMap({});
      setPendingNewCount(0);
      setListState("empty");
      lastLoadedAtRef.current = Date.now();
      return;
    }

    if (locationUnset) {
      if (unsetPreview) {
        /**
         * 미리 보기 중 — 확정 전 목록 상태는 「보이는 중」. 브라우즈 식별을 미리 보기 동네로 시작해 두어,
         * 확정 동네가 같으면 전환 없이 제자리 갱신, 다르면 전환(목록 비우고 새로 읽기)으로 처리된다.
         */
        if (!browseIdentityInitializedRef.current) {
          browseIdentityInitializedRef.current = true;
          browseIdentityPrevRef.current = unsetPreview.identityKey;
        }
        guestSeedPreviewShownRef.current = unsetPreview.source === "guest_seed";
        setPosts((prev) => (prev.length > 0 ? prev : unsetPreview.boot.posts));
        setFavoriteMap((prev) => (Object.keys(prev).length > 0 ? prev : unsetPreview.boot.favoriteMap ?? {}));
        setListState("idle");
        return;
      }
      setListState("loading");
      return;
    }

    if (initialHomeTradeFeed && allowRscHomeListSeedRef.current && locationAll && !q) {
      primeHomePostsCache(
        homePostListOptions,
        initialHomeTradeFeed
      );
    }

    const boot =
      tradeState === "latest" && allowRscHomeListSeedRef.current && locationAll && !q
        ? initialHomeTradeFeed ?? peekCachedPostsForHome(homePostListOptions)
        : peekCachedPostsForHome(homePostListOptions);

    const identityTransition = detectBrowseIdentityTransition(browseIdentityKey);

    // Retained list presentation session (load-more + deep product continuity across detail).
    // Prefer retained for THIS identity even if searchParams flickered (false transition).
    const retained = peekTradeListPresentationSessionForIdentity(browseIdentityKey);
    if (retained && retained.posts.length > 0) {
      silentRequestIdRef.current += 1;
      serverPageRef.current = retained.serverPage;
      serverNextCursorRef.current = retained.serverNextCursor ?? null;
      setServerHasMore(retained.serverHasMore);
      setPosts(retained.posts);
      setFavoriteMap(retained.favoriteMap ?? {});
      setPendingNewCount(0);
      setListState(retained.posts.length === 0 ? "empty" : "idle");
      lastLoadedAtRef.current = Date.now();
      const selectedIdx =
        retained.selectedProductId != null
          ? retained.productIds.indexOf(retained.selectedProductId)
          : -1;
      const need = Math.max(
        retained.visibleCount,
        selectedIdx >= 0 ? selectedIdx + 1 : 0,
        MARKETPLACE_LIST_CLIENT_PAGE_SIZE
      );
      retainedVisibleCountRef.current = need;
      /** LIST-01: 상세에서 돌아와 세션을 복원했으면 그 사이 숨김·판매된 글을 맞춘다 */
      queueMicrotask(() => void reconcileVisibleRowsWithServer());
      return;
    }

    if (identityTransition) {
      silentRequestIdRef.current += 1;
      serverPageRef.current = 1;
      serverNextCursorRef.current = null;
      setServerHasMore(false);
      setListPaginationEpoch((n) => n + 1);
      allowRscHomeListSeedRef.current = false;
      setPosts([]);
      setFavoriteMap({});
      setPendingNewCount(0);
    }

    if (tradeHomeBootSkipsNetworkLoad(boot) && !identityTransition) {
      silentRequestIdRef.current += 1;
      serverPageRef.current = 1;
      serverNextCursorRef.current = boot!.nextCursor ?? null;
      setServerHasMore(boot!.hasMore === true);
      setPosts((prev) => patchHomeTradePostsRows(prev, boot!.posts));
      setFavoriteMap(boot!.favoriteMap ?? {});
      setPendingNewCount(0);
      setListState("idle");
      /**
       * 캐시(기기 저장 최대 24h)로 그린 목록 — 그 사이 올라온 새 글은 바로 확인해 「새 매물 N개」로 알린다
       * (2026-10-28 실기: 앱을 다시 켜도 새 글이 당겨서 새로고침 전까지 안 보임). 조용한 재조회 간격 제한을 이 한 번만 푼다.
       */
      lastLoadedAtRef.current = Date.now() - MIN_SILENT_REFRESH_GAP_MS;
      /** LIST-01: 메모리·session·local(최대 24h) 캐시 시드 — 그 사이 숨김·판매된 글을 맞춘다 */
      /** 새 글 확인(조용한 새로 받기)이 끝에 판매 상태도 확인한다 — 그 확인을 못 했을 때만 따로(감사 B3: 판매 상태 확인 2번) */
      queueMicrotask(() => {
        void Promise.resolve(refreshSilentRef.current?.()).then((reconciled) => {
          if (!reconciled) void reconcileVisibleRowsWithServer();
        });
      });
      return;
    }

    if (tradeHomeBootSkipsNetworkLoad(boot) && identityTransition) {
      silentRequestIdRef.current += 1;
      serverPageRef.current = 1;
      serverNextCursorRef.current = boot!.nextCursor ?? null;
      setServerHasMore(boot!.hasMore === true);
      setPosts(boot!.posts);
      setFavoriteMap(boot!.favoriteMap ?? {});
      setPendingNewCount(0);
      setListState("idle");
      /**
       * 캐시(기기 저장 최대 24h)로 그린 목록 — 그 사이 올라온 새 글은 바로 확인해 「새 매물 N개」로 알린다
       * (2026-10-28 실기: 앱을 다시 켜도 새 글이 당겨서 새로고침 전까지 안 보임). 조용한 재조회 간격 제한을 이 한 번만 푼다.
       */
      lastLoadedAtRef.current = Date.now() - MIN_SILENT_REFRESH_GAP_MS;
      /** 새 글 확인(조용한 새로 받기)이 끝에 판매 상태도 확인한다 — 그 확인을 못 했을 때만 따로(감사 B3: 판매 상태 확인 2번) */
      queueMicrotask(() => {
        void Promise.resolve(refreshSilentRef.current?.()).then((reconciled) => {
          if (!reconciled) void reconcileVisibleRowsWithServer();
        });
      });
      return;
    }

    /**
     * Empty boot (posts=[]) is non-authoritative — do not skip load().
     * READY_EMPTY only after getPostsForHome network (or in-memory TTL after a real fetch).
     */
    if (identityTransition) {
      setListState("loading");
    }

    void load({
      forceFreshRankedWindow: !!q || identityTransition,
      replaceList: identityTransition || !!q,
      keepVisibleOnFailure: !identityTransition,
    });
  }, [
    tradeState,
    lguCityId,
    locationAll,
    locationUnset,
    initialHomeTradeFeed,
    load,
    homePostListOptions,
    locationInvalid,
    q,
    browseIdentityKey,
    detectBrowseIdentityTransition,
    reconcileVisibleRowsWithServer,
    unsetPreview,
  ]);

  useEffect(() => {
    const q = searchParams.toString();
    rememberTradeListReturnHref(q ? `${pathname}?${q}` : pathname);
  }, [pathname, searchParams]);

  const marketScrollRouteKey = useMemo(
    () => buildTradeMarketListScrollRouteKey(pathname || "/market", searchParams.toString()),
    [pathname, searchParams]
  );
  useTradeMarketSelectedListingReturn(
    marketScrollRouteKey,
    /** 첫 그리기 제한 중에는 방금 본 카드가 아직 안 그려졌을 수 있다 — 다 그린 뒤 표시(재감사) */
    posts.length > 0 && listState === "idle" && firstPaintCardCap == null
  );

  /** 글쓰기 완료 등으로 캐시만 비울 때 — 동일 URL에 머물러도 즉시 재요청 */
  useEffect(() => {
    const onBust = () => {
      allowRscHomeListSeedRef.current = false;
      void load({ keepVisibleOnFailure: true });
    };
    window.addEventListener(TRADE_POST_LIST_CACHE_INVALIDATED, onBust);
    return () => window.removeEventListener(TRADE_POST_LIST_CACHE_INVALIDATED, onBust);
  }, [load]);

  /**
   * 리스트→상세 미리받기 = 카드 링크(화면에 보이는 카드, 본문까지)와 누르기 시작(`PostCard` 누름 미리받기, 본문까지)만.
   * 예전 한가할 때 상단 16개 일괄 `router.prefetch` 는 `/post/[id]` 에 로딩 경계가 없어 11개가 **데이터 없이 경로만** 받았다
   * (실측 2026-12-03, 감사 `lounge-entry-full-audit` §2 B1·§3 2단계) — 계약 `.cursor/rules/trade-post-detail-chat-hot-path.mdc` §4 갱신.
   */


  const listPagination = useTradeChatListClientPagination({
    items: posts,
    pageSize: MARKETPLACE_LIST_CLIENT_PAGE_SIZE,
    // Identity/epoch only — post fingerprint resetKey wiped load-more on append/restore.
    resetKey: `${browseIdentityKey}:${listPaginationEpoch}`,
    restoredVisibleCount: retainedVisibleCountRef.current,
  });
  /**
   * Presentation floor from retained session — pagination hook state can briefly collapse
   * on remount/resetKey flicker; never paint below the retained window while session lives.
   */
  const retainedVisibleFloor = (() => {
    const s = peekTradeListPresentationSessionForIdentity(browseIdentityKey);
    if (!s || s.posts.length === 0) return 0;
    const selectedIdx =
      s.selectedProductId != null ? s.productIds.indexOf(s.selectedProductId) : -1;
    return Math.max(
      s.visibleCount,
      selectedIdx >= 0 ? selectedIdx + 1 : 0,
      MARKETPLACE_LIST_CLIENT_PAGE_SIZE
    );
  })();
  const presentationVisibleCount = Math.max(listPagination.visibleCount, retainedVisibleFloor);
  const visiblePosts =
    presentationVisibleCount >= posts.length
      ? posts
      : posts.slice(0, presentationVisibleCount);
  /** 첫 그리기 제한이 실제로 카드를 줄이는 중인지(보이는 목록이 제한보다 길 때만) */
  const firstPaintCardCapActive = firstPaintCardCap != null && visiblePosts.length > firstPaintCardCap;
  /** Owner 2026-10-28 「샘플 섞기」: 검색이 아닐 때만 샘플을 섞는다 */
  const showcaseItemsRaw = useTradeShowcaseItems(null, !q);
  /** 샘플도 목록 조건(가격·판매완료·품목 옵션)을 따른다 */
  const showcaseSearchKey = searchParams.toString();
  const showcaseItems = useMemo(
    () => filterTradeShowcaseForSearch(showcaseItemsRaw, showcaseSearchKey),
    [showcaseItemsRaw, showcaseSearchKey]
  );
  const showcasePlan = useMemo(
    () => planTradeShowcaseInterleave(visiblePosts, showcaseItems),
    [visiblePosts, showcaseItems]
  );
  const [showcaseOpen, setShowcaseOpen] = useState<TradeShowcaseItem | null>(null);
  const showcaseRest = useTradeShowcasePaging(showcasePlan.rest);

  useLayoutEffect(() => {
    const seedVisible = retainedVisibleCountRef.current;
    if (seedVisible == null || seedVisible <= 0) return;
    const retained = peekTradeListPresentationSessionForIdentity(browseIdentityKey);
    const selectedIdx =
      retained?.selectedProductId != null
        ? retained.productIds.indexOf(retained.selectedProductId)
        : -1;
    const need = Math.max(
      seedVisible,
      selectedIdx >= 0 ? selectedIdx + 1 : 0,
      MARKETPLACE_LIST_CLIENT_PAGE_SIZE
    );
    if (listPagination.visibleCount >= need && posts.length >= Math.min(need, posts.length || need)) {
      if (listPagination.visibleCount >= need) {
        retainedVisibleCountRef.current = null;
      }
      return;
    }
    listPagination.restoreVisibleCount(need);
    // Keep seed until visibleCount actually matches — resetKey flicker may collapse once.
  }, [listPagination, posts.length, browseIdentityKey]);

  useLayoutEffect(() => {
    if (posts.length === 0) return;
    if (listState === "loading" || listState === "error") return;
    /** 동네 확정 전 미리 보기 목록은 표시 세션에 남기지 않는다 — 동네 없는 식별 키로 다른 동네 행이 저장되지 않게(재감사 PR C 2) */
    if (locationUnset) return;
    if (retainedVisibleCountRef.current != null) return;
    const selected = peekTradeListPresentationSessionForIdentity(browseIdentityKey);
    const selectedIdx =
      selected?.selectedProductId != null ? posts.findIndex((p) => p.id === selected.selectedProductId) : -1;
    const visibleCount = Math.max(
      presentationVisibleCount,
      selected?.visibleCount ?? 0,
      selectedIdx >= 0 ? selectedIdx + 1 : 0,
      posts.length > 0 ? MARKETPLACE_LIST_CLIENT_PAGE_SIZE : 0
    );
    commitTradeListPresentationSession({
      identity: browseIdentityKey,
      posts,
      favoriteMap,
      visibleCount,
      serverPage: serverPageRef.current,
      serverHasMore,
      serverNextCursor: serverNextCursorRef.current,
    });
  }, [
    browseIdentityKey,
    posts,
    favoriteMap,
    presentationVisibleCount,
    serverHasMore,
    listState, locationUnset]);

  const loadMoreFeed = useCallback(async () => {
    if (listPagination.hasMore) {
      listPagination.loadMore();
      return;
    }
    if (!serverHasMore || loadingMoreServer || locationInvalid || locationUnset) return;
    /* PTR 진행 중 append 금지 — 새 1페이지와 이전 목록 N+1 페이지 혼합 방지 */
    if (ptrRefreshInFlightRef.current) return;
    setLoadingMoreServer(true);
    const nextPage = serverPageRef.current + 1;
    const requestId = ++latestRequestIdRef.current;
    /** 로딩 플래그 소유권 — PTR 이 requestId 를 올려도 이 append 가 끝나면 반드시 해제 (PTR D1) */
    const loadMoreSeq = ++loadMoreSeqRef.current;
    try {
      const res = await getPostsForHome({
        ...homePostListOptions,
        page: nextPage,
        cursor: serverNextCursorRef.current,
      });
      if (!listMountedRef.current || requestId !== latestRequestIdRef.current) return;
      /* 실패 시 페이지·hasMore 유지 → 재시도 가능 */
      if (res.failed) return;
      serverPageRef.current = nextPage;
      serverNextCursorRef.current = res.nextCursor ?? null;
      setServerHasMore(res.hasMore);
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const appended = res.posts.filter((p) => {
          const id = p.id?.trim();
          return id && !seen.has(id);
        });
        if (appended.length === 0) return prev;
        const next = [...prev, ...appended];
        // Reveal newly fetched rows — pagination no longer resets on length growth,
        // but visible window must advance past the prior fully-shown end.
        queueMicrotask(() => {
          listPagination.restoreVisibleCount(next.length);
        });
        return next;
      });
      setFavoriteMap((prev) => ({ ...prev, ...res.favoriteMap }));
    } finally {
      if (loadMoreSeq === loadMoreSeqRef.current && listMountedRef.current) {
        setLoadingMoreServer(false);
      }
    }
  }, [
    homePostListOptions,
    listPagination.hasMore,
    listPagination.loadMore,
    listPagination.restoreVisibleCount,
    loadingMoreServer,
    locationInvalid,
    locationUnset,
    serverHasMore,
  ]);
  const tradeHomeAdSessionId = useMemo(
    () => getOrCreateFeedAdSessionId("trade:home"),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- epoch 는 당겨 새로고침 뒤 저장값을 다시 읽는 신호
    [tradeHomeAdShuffleEpoch]
  );
  /** F3: 광고 줄은 실제 그리는 순서(남은 샘플·구분 줄·글·끼운 샘플)의 칸 위치로 정한다 — 줄 중간 빈칸 없음 */
  const tradeHomeGridColumnCount = useGridColumnCount(listMeasureRef, TRADE_FEED_MOBILE_COLUMN_COUNT, tradeFeedGridColumnsForViewport);
  const tradeHomeListEnded = !(listPagination.hasMore || serverHasMore);
  const tradeHomeAdPlan = useMemo(
    () =>
      planTradeGridFeedAds(
        visiblePosts.map((post, index) => ({
          cellsBefore: tradeHomeListEnded && post.id === showcasePlan.firstSoldId ? showcaseRest.shown.length : 0,
          dividerBefore: shouldShowTradeListSectionDivider(visiblePosts[index - 1]?.list_section, post.list_section, index),
          cellsAfter: showcasePlan.afterPostId.has(post.id) ? 1 : 0,
        })),
        feedAdSlotSeed({
          surfaceKey: "trade:home",
          feedSessionId: tradeHomeAdSessionId,
        }),
        tradeHomeGridColumnCount,
        // v6 FAIL 4: 목록 끝 샘플까지 칸을 센다(실제 글 뒤 샘플이 줄을 끝내면 그 자리에 광고)
        tradeHomeListEnded && !showcasePlan.firstSoldId ? showcaseRest.shown.length : 0
      ),
    [
      visiblePosts,
      tradeHomeListEnded,
      showcasePlan,
      showcaseRest.shown.length,
      tradeHomeAdSessionId,
      tradeHomeGridColumnCount,
    ]
  );

  /**
   * CUT H: silent fetch must not apply incoming order (auto unshift).
   * Pending N = unseen incoming ids. PTR / cache-bust `load()` still applies page-1.
   */
  /** 반환 = 보이는 글 판매 상태 확인(`reconcileVisibleRowsWithServer`)을 했는지 — 저장본 첫 그림이 확인을 두 번 하지 않게(감사 B3) */
  const refreshSilent = useCallback(async (): Promise<boolean> => {
    if (locationInvalid || locationUnset) return false;
    /**
     * 오류 화면·읽는 중에는 돌지 않는다 — 오류 회복은 `useRetryOnReconnect` 의 `load()`(1쪽 + 다음 쪽 정보)가 맡는다.
     * 예전: 조용한 갱신이 성공해도 오류 화면이 남음(기기 재현 12-03 11:05) · 이 경로로 회복하면 무한 스크롤 정보가 비어 2쪽을 못 받음(재감사 N3)
     * · 복귀 때 다시 시도와 겹쳐 목록 요청 2건(재감사 F7).
     */
    if (listStateRef.current === "error" || listStateRef.current === "loading") return false;
    if (q) return false;
    if (Date.now() - lastLoadedAtRef.current < MIN_SILENT_REFRESH_GAP_MS) {
      /** 설계 §1-3: 새 글 확인은 30초 간격이지만, 보이는 글의 숨김·삭제 확인은 복귀할 때마다 한다 */
      void reconcileVisibleRowsWithServer();
      return true;
    }
    const requestId = ++silentRequestIdRef.current;
    const refreshIdentity = silentRefreshIdentityRef.current;
    if (browseIdentityPrevRef.current !== refreshIdentity) {
      return false;
    }
    try {
      /** 거래 C L-5: 새 글 확인은 클라이언트·HTTP 캐시를 거치지 않는다 */
      const res = await getPostsForHome({ ...homePostListOptions, bypassClientCache: true });
      if (!listMountedRef.current || requestId !== silentRequestIdRef.current) return false;
      if (browseIdentityPrevRef.current !== refreshIdentity) return false;
      /**
       * 실패를 빈 목록으로 오인하지 않음 (감사 resume-network-recovery-2026-12-03 §3-2) — 목록·시각을 건드리지 않아야
       * 다음 복귀에서 다시 확인한다(예전: 실패해도 시각을 찍어 30초 동안 조용한 갱신을 막음).
       */
      if (res.failed) return false;
      /** 받는 동안 오류 화면이 됐으면(다른 읽기 실패) 결과를 버린다 — 회복은 load 가 맡는다 */
      if ((listStateRef.current as ListState) === "error") return false;
      const current = postsRef.current;
      if (current.length === 0) {
        setPosts((prev) => patchHomeTradePostsRows(prev, res.posts));
        setPendingNewCount(0);
      } else {
        setPosts((prev) => patchHomeTradePostsInPlace(prev, res.posts, isSameHomeTradePostRow));
        setPendingNewCount(countPendingNewHomeListings(current, res.posts, postHasTradePromotionOverlay));
      }
      setFavoriteMap(res.favoriteMap);
      lastLoadedAtRef.current = Date.now();
      /** LIST-01: 1쪽 결과로는 숨김·삭제를 알 수 없다(2쪽일 수 있음) — 표시 중인 id 를 직접 확인 */
      void reconcileVisibleRowsWithServer();
      return true;
    } catch {
      /* 기존 목록 유지 */
      return false;
    }
  }, [homePostListOptions, locationInvalid, locationUnset, q, reconcileVisibleRowsWithServer]);
  useLayoutEffect(() => {
    refreshSilentRef.current = refreshSilent;
  }, [refreshSilent]);

  const applyPendingHomeFreshness = useCallback(async () => {
    setPendingNewCount(0);
    invalidateHomePostsCache({ notifyListReload: false });
    allowRscHomeListSeedRef.current = false;
    await load({ keepVisibleOnFailure: true });
  }, [load]);

  useEffect(() => {
    const onReset = (ev: Event) => {
      // R-A: matching-identity invalidation — prefer event detail, fall back to live browse key.
      const fromEvent =
        typeof (ev as CustomEvent<{ identity?: string }>).detail?.identity === "string"
          ? (ev as CustomEvent<{ identity?: string }>).detail!.identity!.trim()
          : "";
      const identityToClear = fromEvent || browseIdentityKey;
      if (identityToClear) {
        clearTradeListPresentationSession(identityToClear);
      }
      retainedVisibleCountRef.current = null;
      serverPageRef.current = 1;
      serverNextCursorRef.current = null;
      setServerHasMore(false);
      setListPaginationEpoch((n) => n + 1);
      allowRscHomeListSeedRef.current = false;
      browseIdentityInitializedRef.current = false;
      browseIdentityPrevRef.current = null;
      latestRequestIdRef.current += 1;
      silentRequestIdRef.current += 1;
      lastLoadedAtRef.current = 0;
      setPosts([]);
      setFavoriteMap({});
      setPendingNewCount(0);
      setListState("loading");
    };
    window.addEventListener(MARKETPLACE_BROWSE_RESET_EVENT, onReset);
    return () => window.removeEventListener(MARKETPLACE_BROWSE_RESET_EVENT, onReset);
  }, [browseIdentityKey]);

  /** bfcache 복원 + 탭/앱 복귀 + 포커스만 바뀌는 복귀 — 한 훅·동일 디바운스 정책 */
  useRefetchOnPageShowRestore(() => void refreshSilent(), {
    enableVisibilityRefetch: true,
    visibilityDebounceMs: 450,
    enableWindowFocusRefetch: true,
    windowFocusDebounceMs: 400,
  });

  useEffect(() => {
    listMountedRef.current = true;
    return () => {
      listMountedRef.current = false;
      latestRequestIdRef.current += 1;
      silentRequestIdRef.current += 1;
    };
  }, []);

  /** 다른 화면(상세·시트 등)에서 찜 변경 시 하트 표시 동기화 */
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

  const handleRetry = useCallback(() => {
    setListState("loading");
    void load();
  }, [load]);
  /** 연결 복귀 자동 다시 읽기용 — 같은 다시 시도지만 끝날 때까지 기다린다(조정자 중복 방지) */
  const retryListAwaitable = useCallback(() => {
    setListState("loading");
    return load();
  }, [load]);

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

  const handleFavoriteChange = useCallback((postId: string, isFavorite: boolean) => {
    setFavoriteMap((prev) => ({ ...prev, [postId]: isFavorite }));
  }, []);

  /** 설계 §1-3: 관리자·판매자 숨김·삭제 방송 → 열어 둔 목록에서 바로 뺀다(세션 목록은 posts 로 다시 저장된다) */
  useTradeListingVisibilityRemoval((postId) => handleMenuAction(postId, "delete_own"));

  /** 동네 확정 전 미리 보기 목록이 보이는 중(PR C) — 스피너·「대표주소 지역 확인 불가」 안내 대신 목록 */
  const unsetPreviewVisible = locationUnset && unsetPreview != null && posts.length > 0;
  const showEmpty =
    locationInvalid ||
    /**
     * 실기 FAIL 12-03 18:35: 미리 보기 중에도 「동네 확인 중」이 빈 화면 조건이라 「대표주소의 지역을 확인할 수 없습니다」가
     * 약 0.8초 나온 뒤 목록이 나왔다 — 미리 보기가 보이는 동안은 빈 화면이 아니다.
     */
    (locationUnresolved && !unsetPreviewVisible) ||
    listState === "empty" ||
    (!locationUnset && posts.length === 0);
  /** Location hydrate gave up (address API error) — error + retry, not endless loading. */
  const showLocationHydrateError = locationUnset && locationHydrateFailed;
  const showError = listState === "error" || showLocationHydrateError;
  /**
   * 오류 화면일 때만 — 같은 「다시 시도」를 앱 복귀·연결 복귀에 자동으로 (설계 §5-2 D3).
   * - 목록 오류: `load()`(1쪽·쪽수 정보까지). 오류 중에는 `refreshSilent` 가 돌지 않아 복귀당 목록 요청 1건(재감사 F7·N3·N4).
   * - 동네 확인 오류(기기 재현 12-03 의 화면): 동네 확인 다시 시도. 거래 위치 하드락 「상한 있는 재시도 → 오류 + 사용자 다시 시도」의
   *   오류 화면·버튼은 그대로이고, 자동은 앱 복귀마다 1회·보이는 구간당 연결 복귀 1회뿐(무한 반복 없음) — Owner 확인 대상.
   */
  useRetryOnReconnect(
    showLocationHydrateError ? "trade-market-location" : "trade-market-list",
    showError,
    showLocationHydrateError ? retryLocationHydrate : retryListAwaitable
  );
  /** 동네 확정 전 미리 보기 목록이 보이는 중이면 흰 스피너를 그리지 않는다(PR C) */
  const showLoading =
    !locationInvalid &&
    !showLocationHydrateError &&
    (listState === "loading" || (!unsetPreviewVisible && (locationUnresolved || locationUnset)));
  const rootClass = "min-w-0 w-full max-w-full";
  /** 거래 전용 `<ul>` — 카드 간·리스트 상하 여백 최소(`TRADE_FEED_LIST_WRAP_CLASS`) */
  const listClass = TRADE_FEED_LIST_WRAP_CLASS;

  useLayoutEffect(() => {
    if (showLoading || showError || showEmpty) return;
    /** 1회 지표는 첫 그리기 제한이 풀린 뒤(실제 목록 전체) 기록한다(재감사) */
    if (firstPaintCardCap != null) return;
    const mapItemCount =
      posts.length === 0
        ? 0
        : Math.min(posts.length, listPagination.visibleCount > 0 ? listPagination.visibleCount : posts.length);
    recordTradeListMetricOnce("trade_list_product_list_render_start_ms");
    recordTradeListMetricOnce("trade_list_first_render_map_item_count", mapItemCount);
    recordTradeListMetricOnce("trade_list_product_list_render_end_ms");
    const root = listMeasureRef.current;
    if (!root) return;
    recordTradeListMetricOnce("trade_list_first_render_image_component_count", root.querySelectorAll("img").length);
    /**
     * 처음 보이는 카드 수 지표 — 1회만, 그리고 다음 프레임에서 잰다. 예전에는 목록이 바뀔 때마다 이 layout effect 안에서 모든 카드
     * 링크의 `getBoundingClientRect` 를 읽어(지표는 이미 기록됐어도) 방금 붙은 화면의 배치를 강제로 즉시 계산했다(감사 2026-12-03 §6 P4).
     */
    if (isTradeListMetricRecorded("trade_list_initial_visible_card_count")) return;
    const raf = window.requestAnimationFrame(() => {
      const links = Array.from(root.querySelectorAll('a[href^="/post/"]')).filter(
        (node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement
      );
      if (links.length === 0) return;
      const viewportH = window.innerHeight;
      const initialVisibleCount = links.filter((node) => {
        const rect = node.getBoundingClientRect();
        return rect.top < viewportH && rect.bottom > 0;
      }).length;
      recordTradeListMetricOnce("trade_list_initial_visible_card_count", initialVisibleCount);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [showEmpty, showError, showLoading, listPagination.visibleCount, posts.length, firstPaintCardCap]);

  /**
   * 이벤트 배너 칸 — 목록 대기·목록 화면이 **같은 요소**를 같은 자리(조각 안 3번째)에 둔다(배너 부품이 다시 만들어지지 않음 · 감사 L4).
   * v5 D1: 배너가 없으면 빈 칸(8px)을 남기지 않는다(`empty:hidden`).
   */
  const tradeEventHeroHost = (
    <div className={MARKET_EVENT_HERO_HOST_CLASS} data-trade-event-hero-host="1">
      <EventPromotionHeroBanner placement="TRADE_HOME" refreshSignal={tradeHomeAdShuffleEpoch} />
    </div>
  );

  if (showLoading) {
    /**
     * 이벤트 배너 칸은 목록 화면과 **같은 자리(순서)·같은 요소**로 둔다 — 목록이 와도 배너 부품이 다시 만들어지지 않고(다시 받기 없음),
     * 배너가 대기 중에 오면 그 자리에서 이어진다. 기억한 배너가 있으면 배너 부품이 받기 전에 같은 비율 자리를 그린다
     * (전체 감사 L4 · `MarketHubFirstFold` 와 같은 칸 · `MARKET_EVENT_HERO_HOST_CLASS`).
     */
    return (
      <>
        {tradePullRefreshRegister}
        {null}
        {tradeEventHeroHost}
        <div className={rootClass}>
          <MarketListPendingPlaceholder />
        </div>
      </>
    );
  }

  if (showError) {
    return (
      <>
        {tradePullRefreshRegister}
        <div className={rootClass}>
          <TradeListErrorState
            onRetry={showLocationHydrateError ? retryLocationHydrate : handleRetry}
          />
        </div>
      </>
    );
  }

  if (showEmpty) {
    const cityLabel = q?.trim() ? null : cityEmptyLabel;
    if (locationUnresolved) {
      return (
        <>
          {tradePullRefreshRegister}
          <div className={rootClass}>
            <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
              <p className="text-[14px] text-sam-muted">{t("trade_location_my_region_missing")}</p>
              <button
                type="button"
                className="text-[14px] font-medium text-signature"
                onClick={() => requestOpenTradeLocationSheet()}
              >
                {t("trade_location_sheet_title")}
              </button>
            </div>
          </div>
        </>
      );
    }
    if (locationInvalid) {
      return (
        <>
          {tradePullRefreshRegister}
          <div className={rootClass}>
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
          </div>
        </>
      );
    }
    return (
      <>
        {tradePullRefreshRegister}
        <div className={rootClass}>
          {cityLabel ? (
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
          ) : showcaseItems.length > 0 ? null : (
            <EmptyState searchQuery={q} />
          )}
          {/* 실제 글이 없으면 샘플이 목록 자리를 채운다(검색 중에는 넣지 않음 — 훅이 빈 목록) */}
          <TradeShowcaseGrid items={showcaseItems} onOpen={setShowcaseOpen} />
          <TradeShowcaseSheet item={showcaseOpen} onClose={() => setShowcaseOpen(null)} />
        </div>
      </>
    );
  }

  /** 피드 배너 1자리 — 글 뒤·샘플 묶음 안 모두 같은 부품 (D-29: 검색어가 있으면 끼우지 않는다) */
  const renderTradeHomeFeedAd = (slotOrdinal: number) =>
    q?.trim() ? null : (
      <FeedAdBannerCarousel
        domain="trade"
        placement="TRADE_HOME"
        surfaceKey="trade:home"
        feedSessionId={tradeHomeAdSessionId}
        slotOrdinal={slotOrdinal}
        campaignPool={feedAdPool ?? []}
      />
    );

  return (
    <>
      {tradePullRefreshRegister}
      {pendingNewCount > 0 && !q ? (
        /** v5 D1: 높이 0 으로 띄운다 — 알림이 떠도 배너·목록이 밀리지 않는다(동작은 CUT H 그대로) */
        <div className="pointer-events-none sticky top-0 z-[9] h-0" data-trade-new-listings-cta="1">
          <button
            type="button"
            className="pointer-events-auto absolute left-1/2 top-2 -translate-x-1/2 whitespace-nowrap rounded-full bg-signature px-4 py-2 text-[14px] font-semibold text-white shadow-md"
            onClick={() => void applyPendingHomeFreshness()}
          >
            {safeT("trade_market_new_listings_cta", { vars: { count: pendingNewCount } })}
          </button>
        </div>
      ) : null}
      {tradeEventHeroHost}
      <ul
        ref={listMeasureRef}
        className={`${rootClass} ${listClass}`}
        data-trade-list-presentation-identity={browseIdentityKey}
        data-trade-list-presentation-posts={String(posts.length)}
        data-trade-list-presentation-visible={String(presentationVisibleCount)}
        data-trade-list-presentation-hook-visible={String(listPagination.visibleCount)}
        data-trade-list-presentation-floor={String(retainedVisibleFloor)}
      >
        {(firstPaintCardCapActive ? visiblePosts.slice(0, firstPaintCardCap!) : visiblePosts).map((post, index) => (
          <Fragment key={`list-row-${post.id}`}>
          {!(listPagination.hasMore || serverHasMore) && post.id === showcasePlan.firstSoldId
            ? showcaseRest.shown.map((item, k) => (
                <Fragment key={`showcase-${item.id}`}>
                  <li className="min-w-0">
                    <TradeShowcaseCard item={item} onOpen={setShowcaseOpen} />
                  </li>
                  {tradeHomeAdPlan.inCellsBeforeByIndex.get(index)?.afterCells === k + 1
                    ? renderTradeHomeFeedAd(tradeHomeAdPlan.inCellsBeforeByIndex.get(index)!.slotOrdinal)
                    : null}
                </Fragment>
              ))
            : null}
          {shouldShowTradeListSectionDivider(visiblePosts[index - 1]?.list_section, post.list_section, index) ? (
            <TradeListSectionDivider section={post.list_section ?? ""} query={listSectionQuery} atTop={index === 0} />
          ) : null}
          <Fragment key={post.id}>
            <li className="min-w-0">
              {(() => {
                const composition = propsForCategoryId(post.category_id);
                return (
                  <PostCard
                    post={post}
                    isFirstCard={index === 0}
                    priorityThumb={index < FEED_LCP_PRIORITY_COUNT}
                    isFavorite={favoriteMap[post.id]}
                    onFavoriteChange={handleFavoriteChange}
                    onMenuAction={handleMenuAction}
                    skinKey={composition?.skinKey}
                    categorySlug={composition?.categorySlug}
                    fieldComposition={composition?.fieldComposition}
                  />
                );
              })()}
            </li>
            {/* D-29 (2026-11-04): 검색어가 있으면 피드 배너를 끼우지 않는다 */}
            {!q?.trim() && shouldInjectFeedAdAtContentIndex(index, tradeHomeAdPlan) ? (
              renderTradeHomeFeedAd(tradeHomeAdPlan.slotOrdinalByContentIndex.get(index) ?? 0)
            ) : null}
          </Fragment>
          {showcasePlan.afterPostId.get(post.id) ? (
            <li className="min-w-0">
              <TradeShowcaseCard item={showcasePlan.afterPostId.get(post.id)!} onOpen={setShowcaseOpen} />
            </li>
          ) : null}
          {tradeHomeAdPlan.inCellsAfterByIndex.get(index)
            ? renderTradeHomeFeedAd(tradeHomeAdPlan.inCellsAfterByIndex.get(index)!.slotOrdinal)
            : null}
          </Fragment>
        ))}
        {/* 끼우고 남은 샘플 — 실제 글을 끝까지 받은 뒤 같은 그리드에 이어서(판매완료 글이 있으면 그 앞 · 검색 제외) · 첫 그리기 제한 중에는 이어 그릴 때 */}
        {!firstPaintCardCapActive && !(listPagination.hasMore || serverHasMore) && !showcasePlan.firstSoldId
          ? showcaseRest.shown.map((item, k) => (
              <Fragment key={`showcase-${item.id}`}>
                <li className="min-w-0">
                  <TradeShowcaseCard item={item} onOpen={setShowcaseOpen} />
                </li>
                {tradeHomeAdPlan.trailing?.afterCells === k + 1
                  ? renderTradeHomeFeedAd(tradeHomeAdPlan.trailing.slotOrdinal)
                  : null}
              </Fragment>
            ))
          : null}
      </ul>

      {/* 거래 C T-1: 하단 탭 clearance 는 목록 묶음 맨 아래(더보기·예시 구역 포함) */}
      <div className={TRADE_FEED_LIST_END_CLEARANCE_CLASS} data-trade-list-end-clearance="1">
        {firstPaintCardCapActive ? null : (
        <TradeListLoadMoreFooter
          hasMore={listPagination.hasMore || serverHasMore}
          loadingMore={listPagination.loadingMore || loadingMoreServer}
          onLoadMore={() => void loadMoreFeed()}
          visibleCount={presentationVisibleCount}
          totalCount={Math.max(listPagination.totalCount, posts.length)}
        />
        )}

        {!firstPaintCardCapActive && !(listPagination.hasMore || serverHasMore) && showcaseRest.hasMore ? (
          <TradeShowcaseMoreButton onClick={showcaseRest.more} />
        ) : null}
        <TradeShowcaseSheet item={showcaseOpen} onClose={() => setShowcaseOpen(null)} />
      </div>

    </>
  );
}

/**
 * 목록 대기 — 하단 탭 뼈대(`BottomNavHubSkeleton` 마켓)와 **같은 사진 격자 부품**(정지 그림).
 * 예전 흰 바탕 스피너는 「격자 뼈대 → 스피너 → 카드」로 한 번 더 바뀌어 깜박였다
 * (실기 12-04 22:39 PHT · 설계 `docs/audit/app-resume-hub-flicker-design-2026-12-04.md` 2-3 · Owner 「승인, 구현」).
 */
function MarketListPendingPlaceholder() {
  return (
    <div className="min-h-[min(42vh,360px)] bg-sam-app" aria-busy="true" data-market-list-pending="1">
      <MarketListPendingGrid marker="list-pending" />
    </div>
  );
}

function EmptyState({ searchQuery }: { searchQuery?: string | null }) {
  const { t } = useI18n();
  /** 검색어가 있으면 「검색 결과가 없습니다」 (T5-B — 무관 매물로 채우지 않음, TM-24) */
  if (searchQuery?.trim()) {
    return (
      <CategoryEmptyState message={t("global_search_empty_title")} subMessage={t("global_search_empty_hint")} />
    );
  }
  /** 카테고리 빈 화면과 같은 컴포넌트·같은 판매 진입 (TM-40) */
  return <CategoryEmptyState message={t("trade_055")} action={<TradeSellEmptyAction />} />;
}

