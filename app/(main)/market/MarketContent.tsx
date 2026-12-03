"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { HomeProductList } from "@/components/home/HomeProductList";
import type { GetPostsForHomeResult } from "@/lib/posts/getPostsForHome";
import { warmMainShellData } from "@/lib/app/warm-main-shell-data";
import { recordTradeListMetricOnce } from "@/lib/runtime/trade-list-entry-debug";
import { resolveTradeSwipeTarget } from "@/lib/trade/swipe/resolve-trade-swipe-target";
import { useTradeTabs } from "@/lib/trade/tabs/use-trade-tabs";
import { commitTradeSwipeTabRoute } from "@/lib/trade/tabs/commit-trade-swipe-tab-route";
import { useLatestMenuNavigation } from "@/contexts/LatestMenuNavigationContext";
import { useInlineWriteSheetNavigationGuard } from "@/lib/navigation/use-inline-write-sheet-navigation-guard";
import { useDibayAppShellAuthority } from "@/lib/device/use-dibay-app-shell";
import { dibayDeviceProfile } from "@/lib/device/dibay-device-profile";
import { useMobileHorizontalSwipePanel } from "@/lib/ui/use-mobile-horizontal-swipe-panel";
import {
  cancelScheduledWhenBrowserIdle,
  isConstrainedNetwork,
  scheduleWhenBrowserIdle,
} from "@/lib/ui/network-policy";
import { MarketCategoryPageClient } from "@/components/market/MarketCategoryPageClient";
import { parseTradeMarketCategoryFromSearch } from "@/lib/trade/tabs/trade-market-feed-href";
import { prewarmBottomNavMarketTab } from "@/lib/main-menu/bottom-nav-tap-prewarm-trade";
import {
  parseMarketplaceBrowseStateFromSearchParams,
  resolveMarketCategorySurfaceQuery,
} from "@/lib/trade/marketplace/marketplace-browse-state";

function MarketTradeFeedBody({
  initialHomeTradeFeed,
  clientFeedInstantBoot = false,
  guestDocumentSeed = null,
}: {
  initialHomeTradeFeed?: GetPostsForHomeResult | null;
  clientFeedInstantBoot?: boolean;
  guestDocumentSeed?: GetPostsForHomeResult | null;
}) {
  return (
    <HomeProductList
      initialHomeTradeFeed={initialHomeTradeFeed ?? undefined}
      clientInstantBoot={clientFeedInstantBoot}
      guestDocumentSeed={guestDocumentSeed}
    />
  );
}

export function MarketContent({
  initialHomeTradeFeed,
  clientFeedInstantBoot = false,
  guestDocumentSeed = null,
}: {
  initialHomeTradeFeed?: GetPostsForHomeResult | null;
  clientFeedInstantBoot?: boolean;
  /** 손님 문서 시드(`/market` page) — 동네 확정 전 미리 보기로만 쓴다 */
  guestDocumentSeed?: GetPostsForHomeResult | null;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { beginMenuNavigation, pendingMenuIntent, isPendingMenuBlockingContent } =
    useLatestMenuNavigation();
  const { guardBeforeNavigate } = useInlineWriteSheetNavigationGuard();

  const categoryQueryFromUrl = parseTradeMarketCategoryFromSearch(searchParams);

  const categoryQueryFromIntent = useMemo(() => {
    if (!pendingMenuIntent?.search) return null;
    return resolveMarketCategorySurfaceQuery(new URLSearchParams(pendingMenuIntent.search));
  }, [pendingMenuIntent]);

  /** CUT-SSOT-6: URL authority; pending ROOT intent hides HOME rows during tab commit lag. */
  const categorySurfaceQuery = useMemo(() => {
    if (categoryQueryFromUrl) return categoryQueryFromUrl;
    if (isPendingMenuBlockingContent && categoryQueryFromIntent) {
      return categoryQueryFromIntent;
    }
    return null;
  }, [categoryQueryFromUrl, categoryQueryFromIntent, isPendingMenuBlockingContent]);

  const { tabs, activeIndex } = useTradeTabs(pathname, categoryQueryFromUrl, searchParams.toString());

  const feedSwipeableRef = useRef<HTMLDivElement | null>(null);
  /** 옆으로 밀기 켜짐 = 기기 프로필 하나 (정보 공유와 같은 규칙 · 라운지 머리글 5판 2026-11-28) */
  const { deviceClass } = useDibayAppShellAuthority();
  const feedSwipeOn = dibayDeviceProfile(deviceClass).feedTopicSwipe;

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

  useLayoutEffect(() => {
    recordTradeListMetricOnce("trade_list_home_content_render_start_ms");
    recordTradeListMetricOnce("trade_list_home_content_render_end_ms");
  }, []);

  useEffect(() => {
    if (tabs.length === 0 || activeIndex < 0) return;
    if (isConstrainedNetwork()) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;

    /** 옆으로 밀기 목적지 중 마켓 목록(둘러보기↔지역)만 미리 받는다 (라운지 머리글 5판) */
    const targets = new Set<string>();
    const search = searchParams.toString();
    for (const dir of ["next", "prev"] as const) {
      const target = resolveTradeSwipeTarget(search, dir);
      if (target.kind === "sort") targets.add(target.href);
    }
    if (targets.size === 0) return;

    const idleId = scheduleWhenBrowserIdle(() => {
      for (const href of targets) {
        void router.prefetch(href);
        prewarmBottomNavMarketTab(href);
      }
    }, 300);
    return () => cancelScheduledWhenBrowserIdle(idleId);
  }, [tabs, activeIndex, router, searchParams]);

  useEffect(() => {
    const cancelWarm = warmMainShellData();
    return () => {
      cancelWarm();
    };
  }, []);

  useEffect(() => {
    recordTradeListMetricOnce("trade_list_hydration_complete_ms");
  }, []);

  const browseStateForSurface = useMemo(
    () => parseMarketplaceBrowseStateFromSearchParams(new URLSearchParams(searchParams.toString())),
    [searchParams]
  );

  return (
    <div className="min-w-0 w-full max-w-full">
      {categorySurfaceQuery ? (
        <MarketCategoryPageClient
          key={categorySurfaceQuery}
          tradeServerSeed={null}
          slugOrId={categorySurfaceQuery}
        />
      ) : (
        <div ref={setMarketFeedSwipeable} className="will-change-transform touch-pan-y min-w-0 w-full max-w-full">
          <MarketTradeFeedBody
            key={`home-feed:${browseStateForSurface.tradeState || "latest"}`}
            initialHomeTradeFeed={initialHomeTradeFeed ?? undefined}
            clientFeedInstantBoot={clientFeedInstantBoot}
            guestDocumentSeed={guestDocumentSeed}
          />
        </div>
      )}
    </div>
  );
}
