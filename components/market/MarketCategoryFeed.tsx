"use client";
import { useI18n } from "@/components/i18n/AppLanguageProvider";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { CategoryWithSettings } from "@/lib/categories/types";
import { getChildCategories, getChildCategoriesForFeedFilter } from "@/lib/categories/getChildCategories";
import { HorizontalDragScroll } from "@/components/community/HorizontalDragScroll";
import { TradeTopicChipsRow } from "@/components/home/TradeTopicChipsRow";
import { PostListByCategory } from "@/components/post/PostListByCategory";
import type { TradeFeedClientSort } from "@/lib/posts/trade-feed-client-cache";
import { parseTradeFeedSortQuery } from "@/lib/posts/parse-trade-feed-sort-query";
import {
  APP_MAIN_HEADER_INNER_CLASS,
} from "@/lib/ui/app-content-layout";
import { TRADE_SECONDARY_TABS_SHELL_CLASS } from "@/lib/trade/ui/secondary-tabs-surface";
import { DIBAY_SECONDARY_TAB_TRACK_CLASS } from "@/lib/ui/dibay-secondary-tabs";
import {
  TRADE_GAP_CATEGORY_BAR_TO_POSTS_CLASS,
  TRADE_GAP_MENU_TO_POSTS_CLASS,
} from "@/lib/trade/ui/post-spacing";
import { useTradeTabs } from "@/lib/trade/tabs/use-trade-tabs";
import { TRADE_CONTENT_SHELL_CLASS } from "@/lib/trade/ui/content-shell";
import { useRegisterTradeSecondaryTabs } from "@/contexts/CategoryListHeaderContext";
import { computeTradeFeedKeyForMarketParent } from "@/lib/posts/trade-feed-key";
import type { PostWithMeta } from "@/lib/posts/schema";
import {
  getPostsByTradeCategoryIds,
  readFreshTradeFeedClientCache,
} from "@/lib/posts/getPostsByCategory";
import { getPostsForHome, peekCachedPostsForHome } from "@/lib/posts/getPostsForHome";
import { marketplaceHomePrewarmOptions, marketplaceFeedLocationExtrasFromUrlOrSession } from "@/lib/trade/marketplace/client-location-fetch";
import { parseMarketplacePublicTradeState } from "@/lib/trade/marketplace/public-listing-status";
import {
  cancelScheduledWhenBrowserIdle,
  isConstrainedNetwork,
  scheduleWhenBrowserIdle,
} from "@/lib/ui/network-policy";
import { resolveTradeSwipeTarget } from "@/lib/trade/swipe/resolve-trade-swipe-target";
import { commitTradeSwipeTabRoute } from "@/lib/trade/tabs/commit-trade-swipe-tab-route";
import { useLatestMenuNavigation } from "@/contexts/LatestMenuNavigationContext";
import { useInlineWriteSheetNavigationGuard } from "@/lib/navigation/use-inline-write-sheet-navigation-guard";
import { useDibayAppShellAuthority } from "@/lib/device/use-dibay-app-shell";
import { dibayDeviceProfile } from "@/lib/device/dibay-device-profile";
import { useMobileHorizontalSwipePanel } from "@/lib/ui/use-mobile-horizontal-swipe-panel";
import { capRecordByOldestTimestamps } from "@/lib/http/memory-map-prune";
import { readCategoryCache } from "@/lib/categories/category-memory-cache";
import { MarketTopicRowPlaceholderNode } from "@/components/market/MarketTopicRowPlaceholder";
import {
  peekMarketCategoryHasTopicRow,
  rememberMarketCategoryTopicRow,
} from "@/lib/lounge/lounge-first-fold-memory";

/**
 * 마켓 2행 주제 칩 — `categories.parent_id = 이 메뉴 id` 인 하위만 표시.
 * (`/admin/menus/trade` · TradeSubtopicsPanel 과 동일 소스. 하위가 없으면 2행 숨김)
 */

/** 1차 거래 탭 `href`는 쿼리 {t("common_none")} — 진입 시 기본 정렬(`latest`)만 유효. 현재 화면 `fs`/`sort`를 쓰면 캐시 키가 어긋난다. */
const NEIGHBOR_MARKET_TAB_FEED_SORT = "latest" as const;

type FeedFilterChild = { id: string; slug: string | null };

const TOPIC_PREFETCH_TS_MAX_KEYS = 80;

/** `peek-trade-market-client-shell` 하위 주제 캐시 수명과 같음 */
const CHILDREN_CACHE_TTL_MS = 45_000;

/**
 * 받은 하위 주제 목록이 「진짜 결과」인가 — 부트스트랩·서버 시드는 `children:<id>` 캐시를 먼저 쓰고 넘긴다.
 * 즉시 셸(`peekTradeMarketClientShell`)은 캐시가 없으면 빈 배열을 넘기므로(아직 모름) 진짜 결과가 아니다.
 */
function isChildrenListFinal(categoryId: string, list: CategoryWithSettings[] | null | undefined): boolean {
  if (list === undefined || list === null) return false;
  if (list.length > 0) return true;
  return readCategoryCache<CategoryWithSettings[]>(`children:${categoryId}`, CHILDREN_CACHE_TTL_MS) != null;
}

export function MarketCategoryFeed({
  category,
  initialChildren,
  initialChildrenForFilter,
  bootstrapFeed,
}: {
  category: CategoryWithSettings;
  /** `/api/categories/market-bootstrap` 로 이미 받은 2행 주제 — 추가 왕복 생략 */
  initialChildren?: CategoryWithSettings[] | null;
  /** 직계 활성 하위 전체 id/slug — 피드 필터 전용(칩 목록과 다를 수 있음). 미주입 시 클라이언트에서 조회 */
  initialChildrenForFilter?: FeedFilterChild[] | null;
  /** bootstrap 첫 페이지 글(키가 현재 필터와 일치할 때만 목록에 사용) */
  bootstrapFeed?: {
    posts: PostWithMeta[];
    hasMore: boolean;
    feedKey: string;
    favoriteMap?: Record<string, boolean>;
  } | null;
}) {
  const { t } = useI18n();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const topicRaw = (searchParams.get("topic")?.trim() ?? "").normalize("NFC");
  const [children, setChildren] = useState<CategoryWithSettings[]>(() => initialChildren ?? []);
  /**
   * 하위 주제 목록이 진짜 결과인가(감사 L6) — 아니면(아직 모름) 이 기기가 기억한 「칩 줄 있음」으로 머리글 칩 줄 자리를 지킨다.
   * `children` 과 같은 렌더에서 함께 바뀐다(한 프레임 줄 빠짐 없음).
   */
  const [childrenFinal, setChildrenFinal] = useState(() => isChildrenListFinal(category.id, initialChildren));
  /** null = 아직 로드 전 · [] = 직계 하위 {t("common_none")}(부모 id 만 필터) */
  const [filterRows, setFilterRows] = useState<FeedFilterChild[] | null>(() =>
    initialChildrenForFilter !== undefined ? initialChildrenForFilter : null
  );
  const topicPrefetchAtRef = useRef<Record<string, number>>({});
  /** 선두 3칩 프리워밍은 카테고리 id 단위로만 1회(Strict Mode 이중 마운트·불리언 플래그 누락 방지) */
  const headTopicPrewarmedCategoryIdRef = useRef<string | null>(null);
  const { tabs, activeIndex } = useTradeTabs(pathname, category.id, searchParams.toString());
  const { beginMenuNavigation } = useLatestMenuNavigation();
  const { guardBeforeNavigate } = useInlineWriteSheetNavigationGuard();

  useEffect(() => {
    topicPrefetchAtRef.current = {};
  }, [category.id]);
  const feedSwipeableRef = useRef<HTMLDivElement | null>(null);
  /** 옆으로 밀기 켜짐 = 기기 프로필 하나 (정보 공유와 같은 규칙 · 라운지 머리글 5판 2026-11-28) */
  const { deviceClass } = useDibayAppShellAuthority();
  const feedSwipeOn = dibayDeviceProfile(deviceClass).feedTopicSwipe;

  useEffect(() => {
    setChildren(initialChildren ?? []);
    setChildrenFinal(isChildrenListFinal(category.id, initialChildren));
  }, [category.id, initialChildren]);

  useEffect(() => {
    if (initialChildrenForFilter !== undefined) {
      setFilterRows(initialChildrenForFilter ?? null);
    }
  }, [category.id, initialChildrenForFilter]);

  /** 부트스트랩 없을 때만 Supabase — 칩·필터 id 를 한 번에 채워 이중 왕복을 줄임 */
  useEffect(() => {
    if (initialChildren !== undefined && initialChildrenForFilter !== undefined) return;

    let cancelled = false;
    void (async () => {
      const needChildren = initialChildren === undefined;
      const needFilter = initialChildrenForFilter === undefined;
      if (!needChildren && !needFilter) return;

      if (needChildren && needFilter) {
        const [a, b] = await Promise.allSettled([
          getChildCategories(category.id),
          getChildCategoriesForFeedFilter(category.id),
        ]);
        if (cancelled) return;
        if (a.status === "fulfilled") setChildren(a.value);
        setChildrenFinal(true);
        if (b.status === "fulfilled") setFilterRows(b.value);
        else setFilterRows([]);
        return;
      }
      if (needChildren) {
        try {
          const list = await getChildCategories(category.id);
          if (!cancelled) setChildren(list);
        } catch {
          /* 기존과 동일 — 칩 실패는 미처리 */
        }
        if (!cancelled) setChildrenFinal(true);
      }
      if (needFilter) {
        try {
          const filterList = await getChildCategoriesForFeedFilter(category.id);
          if (cancelled) return;
          setFilterRows(filterList);
        } catch {
          if (!cancelled) setFilterRows([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [category.id, initialChildren, initialChildrenForFilter]);

  /** 칩 하이라이트: topic 은 피드 풀(activeChildren) 기준으로 유효할 때만 */
  const topicKeyForChips = useMemo(() => {
    if (!topicRaw || filterRows === null) return null;
    const match = filterRows.find((c) => {
      const slug = c.slug?.trim().normalize("NFC");
      return (slug && slug === topicRaw) || c.id === topicRaw;
    });
    return match ? topicRaw : null;
  }, [filterRows, topicRaw]);

  const marketBase = "/market";

  const postSort: TradeFeedClientSort = parseTradeFeedSortQuery(
    searchParams.get("sort") ?? searchParams.get("fs")
  );
  const tradeStateRaw = searchParams.get("tradeState")?.trim() ?? "";
  const tradeState = parseMarketplacePublicTradeState(tradeStateRaw);

  const feedKey = useMemo(() => {
    return computeTradeFeedKeyForMarketParent(category.id, topicRaw, postSort, undefined, {
      tradeState,
    });
  }, [category.id, topicRaw, postSort, tradeState]);
  const initialTradeFeed =
    bootstrapFeed && feedKey && bootstrapFeed.feedKey === feedKey ? bootstrapFeed : null;

  /** 마켓은 어느 상태에서나 다음·이전 목적지가 있다 (둘러보기↔지역, 끝은 모임·정보 공유) */
  const canSwipeNext = true;
  const canSwipePrev = true;

  const swipeToNext = useCallback(() => {
    commitTradeSwipeTabRoute({
      search: searchParams.toString(),
      direction: "next",
      guardBeforeNavigate,
      router,
    });
  }, [searchParams, router, guardBeforeNavigate]);

  const swipeToPrev = useCallback(() => {
    commitTradeSwipeTabRoute({
      search: searchParams.toString(),
      direction: "prev",
      guardBeforeNavigate,
      router,
    });
  }, [searchParams, router, guardBeforeNavigate]);

  const { setSwipeableEl: setMarketFeedSwipeable } = useMobileHorizontalSwipePanel({
    enabled: feedSwipeOn,
    swipeableRef: feedSwipeableRef,
    onCommitNext: swipeToNext,
    onCommitPrev: swipeToPrev,
    canGoNext: canSwipeNext,
    canGoPrev: canSwipePrev,
  });

  /**
   * 인접 탭·스와이프: 즉시 `router.prefetch` + URL 기반 피드 선채움,
   * 탭 key 기반 이웃 카테고리 피드는 idle(380ms)로 한 묶음 정리·{t("common_cancel")}.
   */
  useEffect(() => {
    if (tabs.length === 0 || activeIndex < 0) return;
    if (isConstrainedNetwork()) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;

    let cancelled = false;

    /** 즉시 prewarm 한 부모 id — idle 단계에서 탭 key 와 중복 요청 방지 */
    const tradeParentsWarmedFromHref = new Set<string>();

    const targets = new Set<string>();
    /** 옆으로 밀기 목적지 중 마켓 목록(둘러보기↔지역)만 미리 받는다 — 라운지 머리글 5판: 이웃 카테고리로 밀지 않는다 */
    const search = searchParams.toString();
    for (const dir of ["next", "prev"] as const) {
      const target = resolveTradeSwipeTarget(search, dir);
      if (target.kind === "sort") targets.add(target.href);
    }

    const prewarmTradeSurfaceHref = (href: string) => {
      const pathOnly = (href.split("?")[0] ?? "").trim();
      if (!pathOnly) return;
      if (pathOnly === "/market") {
        const homeHit = peekCachedPostsForHome(
          marketplaceHomePrewarmOptions() ?? { sort: "latest", type: null, tradeState: "latest" }
        );
        const prewarm = marketplaceHomePrewarmOptions();
        if (prewarm && !homeHit?.posts?.length) {
          void getPostsForHome({ page: 1, ...prewarm });
        }
        return;
      }
      const m = pathOnly.match(/^\/market\/([^/]+)$/);
      if (!m) return;
      let parent = m[1]!;
      try {
        parent = decodeURIComponent(parent);
      } catch {
        /* noop */
      }
      const parentNorm = parent.normalize("NFC");
      tradeParentsWarmedFromHref.add(parentNorm);
      const locExtras = marketplaceFeedLocationExtrasFromUrlOrSession();
      if (!locExtras) return;
      const neighborOpts = {
        page: 1,
        sort: NEIGHBOR_MARKET_TAB_FEED_SORT,
        tradeMarketParent: parent,
        topic: "",
        ...locExtras,
      } as const;
      if (readFreshTradeFeedClientCache([], neighborOpts)) return;
      void getPostsByTradeCategoryIds([], neighborOpts);
    };

    for (const href of targets) {
      prewarmTradeSurfaceHref(href);
    }

    const idleId = scheduleWhenBrowserIdle(() => {
      if (cancelled) return;
      const neighborKeys: string[] = [];
      const next = tabs[activeIndex + 1];
      const prev = tabs[activeIndex - 1];
      if (next && next.key !== "all") neighborKeys.push(next.key);
      if (prev && prev.key !== "all") neighborKeys.push(prev.key);
      for (const parentCategoryId of neighborKeys) {
        const pid = parentCategoryId.trim().normalize("NFC");
        if (tradeParentsWarmedFromHref.has(pid)) continue;
        const locExtras = marketplaceFeedLocationExtrasFromUrlOrSession();
        if (!locExtras) continue;
        const idleNeighborOpts = {
          page: 1,
          sort: NEIGHBOR_MARKET_TAB_FEED_SORT,
          tradeMarketParent: parentCategoryId,
          topic: "",
          ...locExtras,
        } as const;
        if (readFreshTradeFeedClientCache([], idleNeighborOpts)) continue;
        void getPostsByTradeCategoryIds([], idleNeighborOpts);
      }
    }, 380);

    return () => {
      cancelled = true;
      cancelScheduledWhenBrowserIdle(idleId);
    };
  }, [tabs, activeIndex, router, searchParams]);

  const prefetchTopicFeed = useCallback(
    (topicKey: string) => {
      const topic = topicKey.trim();
      if (!topic) return;
      if (isConstrainedNetwork()) return;
      const locExtras = marketplaceFeedLocationExtrasFromUrlOrSession();
      if (!locExtras) return;
      if (
        readFreshTradeFeedClientCache([], {
          page: 1,
          sort: postSort,
          tradeMarketParent: category.id,
          topic,
          tradeState,
          ...locExtras,
        })
      )
        return;
      const now = Date.now();
      const throttleKey = `${category.id}\u001f${topic}\u001f${postSort}\u001f${tradeState}`;
      const last = topicPrefetchAtRef.current[throttleKey] ?? 0;
      if (now - last < 10_000) return;
      topicPrefetchAtRef.current[throttleKey] = now;
      capRecordByOldestTimestamps(topicPrefetchAtRef.current, TOPIC_PREFETCH_TS_MAX_KEYS);
      void getPostsByTradeCategoryIds([], {
        page: 1,
        sort: postSort,
        tradeMarketParent: category.id,
        topic,
        tradeState,
        ...locExtras,
      });
    },
    [category.id, postSort, tradeState]
  );

  /**
   * 주제 칩 피드 프리패치 단일 경로: 카테고리당 1회 칩 선두 3개 + 선택 기준 인접 2개 즉시 + 인접 3개 idle.
   * (이전 3분할 effect 중복·정리 비용 제거)
   */
  useEffect(() => {
    if (children.length === 0) return;
    if (isConstrainedNetwork()) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;

    let cancelled = false;

    if (headTopicPrewarmedCategoryIdRef.current !== category.id) {
      const headKeys = children
        .map((c) => (c.slug?.trim() || c.id).normalize("NFC"))
        .filter(Boolean)
        .slice(0, 3);
      if (headKeys.length === 0) {
        headTopicPrewarmedCategoryIdRef.current = category.id;
      } else {
        for (const key of headKeys) {
          if (cancelled) return;
          prefetchTopicFeed(key);
        }
        if (!cancelled) {
          headTopicPrewarmedCategoryIdRef.current = category.id;
        }
      }
    }

    const selectedIndex = children.findIndex((c) => {
      const slug = c.slug?.trim().normalize("NFC");
      return (slug && slug === topicRaw) || c.id === topicRaw;
    });
    const center = selectedIndex >= 0 ? selectedIndex : 0;
    const keysByProximity = children
      .map((c, index) => ({
        key: (c.slug?.trim() || c.id).normalize("NFC"),
        dist: Math.abs(index - center),
      }))
      .filter((item) => item.key && item.dist > 0)
      .sort((a, b) => (a.dist !== b.dist ? a.dist - b.dist : a.key.localeCompare(b.key)));

    for (const row of keysByProximity.slice(0, 2)) {
      if (cancelled) return;
      prefetchTopicFeed(row.key);
    }

    const idleKeys = keysByProximity.slice(0, 3).map((r) => r.key);
    const idleId = scheduleWhenBrowserIdle(() => {
      if (cancelled) return;
      for (const key of idleKeys) {
        prefetchTopicFeed(key);
      }
    }, 120);

    return () => {
      cancelled = true;
      cancelScheduledWhenBrowserIdle(idleId);
    };
  }, [children, topicRaw, prefetchTopicFeed, category.id]);

  const secondaryHeaderNode = useMemo(() => {
    const topicBlock =
      children.length > 0 ? (
        <div className={APP_MAIN_HEADER_INNER_CLASS} data-dibay-tab-tier="filter">
          <HorizontalDragScroll
            className={`${DIBAY_SECONDARY_TAB_TRACK_CLASS} max-w-full`}
            style={{ WebkitOverflowScrolling: "touch" }}
            role="tablist"
            aria-label={t("ui_market_topic_filter_aria")}
          >
            <TradeTopicChipsRow
              marketBasePath={marketBase}
              topics={children}
              selectedTopicKey={topicKeyForChips}
              extraQuery={{ category: category.id }}
              onTopicIntent={prefetchTopicFeed}
            />
          </HorizontalDragScroll>
        </div>
      ) : null;

    if (!topicBlock) return null;

    return (
      <div className={TRADE_SECONDARY_TABS_SHELL_CLASS}>
        <div className="flex w-full min-w-0 flex-col">{topicBlock}</div>
      </div>
    );
  }, [children, marketBase, topicKeyForChips, prefetchTopicFeed, category.id]);

  const tradeSecondaryTabsSyncKey = useMemo(
    () =>
      `${category.id}\u0000${topicKeyForChips ?? ""}\u0000${children.map((c) => c.id).join(",")}\u0000${postSort}\u0000${tradeState}`,
    [category.id, topicKeyForChips, children, postSort, tradeState]
  );

  const hasSecondaryBar = children.length > 0;
  /**
   * 머리글 칩 줄 자리(감사 L6 · §9-3-2): 하위 주제 목록을 아직 모르는 동안, 이 카테고리가 칩 줄을 그렸던 기기면
   * 실제 줄과 같은 46px 자리를 같은 등록 자리에 둔다(하단 탭 뼈대·카테고리 대기와 같은 부품) → 칩이 와도 본문이 밀리지 않는다.
   */
  const rememberedTopicRow = useMemo(
    () => peekMarketCategoryHasTopicRow(category.id) || peekMarketCategoryHasTopicRow(category.slug),
    [category.id, category.slug]
  );
  const topicRowPending = !hasSecondaryBar && !childrenFinal && rememberedTopicRow;
  const topicRowPlaceholderNode = useMemo(() => <MarketTopicRowPlaceholderNode />, []);
  useRegisterTradeSecondaryTabs(
    hasSecondaryBar || topicRowPending,
    hasSecondaryBar ? secondaryHeaderNode : topicRowPlaceholderNode,
    `${tradeSecondaryTabsSyncKey}\u0000${topicRowPending ? "pending" : ""}`
  );
  /** 진짜 결과가 오면 칩 줄 유무를 기기에 남긴다 — 다음 진입 뼈대·대기가 같은 자리를 잡는다 */
  useEffect(() => {
    if (!childrenFinal) return;
    rememberMarketCategoryTopicRow([category.id, category.slug], children.length > 0);
  }, [childrenFinal, children.length, category.id, category.slug]);

  const postsTopGapClass =
    hasSecondaryBar ? TRADE_GAP_CATEGORY_BAR_TO_POSTS_CLASS : TRADE_GAP_MENU_TO_POSTS_CLASS;

  return (
    <div
      ref={setMarketFeedSwipeable}
      className="will-change-transform touch-pan-y min-w-0 w-full max-w-full"
    >
      <div className={`${TRADE_CONTENT_SHELL_CLASS} ${postsTopGapClass}`}>
        <PostListByCategory
          categoryId={category.id}
          tradeFeedServerResolution
          tradeTopicParam={topicRaw}
          category={category}
          sort={postSort}
          initialTradeFeed={initialTradeFeed}
        />
      </div>
    </div>
  );
}
