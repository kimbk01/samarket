"use client";

import { StoreSampleStoreBadge } from "@/components/stores/StoreSampleStoreBadge";
import { appendMarketplaceLocationSearchParams } from "@/lib/trade/marketplace/query-contract";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { SearchInputBar } from "@/components/search/SearchInputBar";
import { LoadFailureState } from "@/components/net/LoadFailureState";
import { useFailureCollapsed } from "@/lib/net/use-network-notice-problem";
import { useRetryOnReconnect } from "@/lib/app-resume/use-retry-on-reconnect";
import type { AppResumeTrigger } from "@/lib/app-resume/app-resume-coordinator";
import { CommunityPostCard } from "@/components/community/CommunityPostCard";
import { PostCard } from "@/components/post/PostCard";
import { useTradeListCompositionMap } from "@/lib/trade/category-form/use-trade-list-composition-map";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { SearchHighlightText } from "@/components/search/global/SearchHighlightText";
import { useSetMainTier1ExtrasOptional } from "@/contexts/MainTier1ExtrasContext";
import { AppCloseIcon } from "@/components/navigation/AppBackButton";
import { HeaderBackRoundButton } from "@/components/navigation/HeaderBackRoundButton";
import { SAM_TIER1_HEADER_ACTION_BTN_CLASS } from "@/lib/ui/tier1-header-icon";
import { SECTOR_HEADER_BACK_CLASS } from "@/lib/ui/sector-header-classes";
import {
  beginGlobalSearchCloseSession,
  closeGlobalSearch,
} from "@/lib/search/global/global-search-navigation-ssot";
import { createGlobalSearchCoordinator, trimGlobalSearchQuery } from "@/lib/search/global/coordinate-search";
import { isSearchableGlobalQuery } from "@/lib/search/global/semantics/is-searchable-query";
import {
  orderGlobalSearchDomains,
  resolveGlobalSearchEntryDomain,
  type GlobalSearchEntryDomain,
} from "@/lib/search/global/semantics/entry-domain";
import {
  matchDeliveryMenuGlobalSearch,
  matchDeliveryStoreGlobalSearch,
} from "@/lib/search/global/semantics/domain-fields";
import { buildMatchedSnippet } from "@/lib/search/global/semantics/match";
import {
  addGlobalRecentSearch,
  getGlobalRecentSearches,
  removeGlobalRecentSearch,
  type GlobalRecentSearch,
} from "@/lib/search/global/recent-searches";
import { searchCommunityForGlobal } from "@/lib/search/global/adapters/community-search-adapter";
import { searchTradeForGlobal } from "@/lib/search/global/adapters/trade-search-adapter";
import { searchDeliveryForGlobal } from "@/lib/search/global/adapters/delivery-search-adapter";
import {
  searchChatForGlobal,
  type GlobalSearchChatHit,
  type GlobalSearchChatKind,
} from "@/lib/search/global/adapters/chat-search-adapter";
import { useTradeMarketplaceLocationHydrate } from "@/lib/trade/location/use-trade-marketplace-location-hydrate";
import { marketplaceLocationFetchGate } from "@/lib/trade/marketplace/client-location-fetch";
import { rememberTradeListReturnHref } from "@/lib/trade/location/trade-list-return-href";
import { markStoreDetailListSeedNavigation } from "@/lib/dibay/store-detail-seed-patch-trace";
import {
  navigateToDeliveryStoreCard,
  navigateToDeliveryStoreProduct,
} from "@/lib/navigation/navigate-to-delivery-store-product";
import { formatStoreCardOutOfRangeLabel } from "@/lib/stores/presentation/resolve-store-list-card-badges";
import { runCommunityMessengerRoomForwardNavigation } from "@/lib/community-messenger/community-messenger-room-forward-navigation";
import { getRoomTypeBadgeLabel } from "@/lib/community-messenger/cm-home-list-copy";
import { resolveMessengerRoomDisplayTitle } from "@/lib/community-messenger/room/messenger-room-display-title";
import { getViewerUserId } from "@/lib/auth/viewer-user-id";
import type { CommunityFeedPostDTO } from "@/lib/community-feed/types";
import type { PostWithMeta } from "@/lib/posts/schema";
import type { DeliverySearchMenu, DeliverySearchStore } from "@/components/delivery/search/DeliverySearchResults";
import { DeliverySearchTopBanner } from "@/components/delivery/search/DeliverySearchTopBanner";
import type { SearchTopBannerSlide } from "@/lib/stores/load-store-search-top-banners";
import { useGlobalSearchDeliveryRecruiting } from "@/lib/search/global/global-search-delivery-recruiting";
import { APP_MAIN_COLUMN_CLASS } from "@/lib/ui/app-content-layout";
import { resolveBodyBottomNavClearanceClass } from "@/lib/layout/main-bottom-nav-hub-clearance";
import { useBottomNavOccupiesClearance } from "@/lib/layout/bottom-nav-scroll-chrome-context";
import { useTradeListingVisibilityRemoval } from "@/lib/trade/listing-visibility/listing-visibility-client";

type DomainLoad = "idle" | "loading" | "ok" | "error";

function globalSearchHref(q: string): string {
  const keyword = trimGlobalSearchQuery(q);
  return keyword ? `/search?q=${encodeURIComponent(keyword)}` : "/search";
}

function GlobalSearchHeaderBackButton({ onClose }: { onClose: () => void }) {
  const { safeT } = useI18n();
  return (
    <HeaderBackRoundButton
      data-global-search-header-back="true"
      className={SECTOR_HEADER_BACK_CLASS}
      aria-label={safeT("global_search_close")}
      onClick={onClose}
    />
  );
}

function GlobalSearchCloseButton({ onClose }: { onClose: () => void }) {
  const { safeT } = useI18n();
  return (
    <button
      type="button"
      data-global-search-close="true"
      className={SAM_TIER1_HEADER_ACTION_BTN_CLASS}
      aria-label={safeT("global_search_close")}
      onClick={onClose}
    >
      <AppCloseIcon className="h-5 w-5" />
    </button>
  );
}

function GlobalSearchStickyInput({
  onKeywordChange,
  submitSearch,
}: {
  onKeywordChange: (value: string) => void;
  submitSearch: (keyword: string) => void;
}) {
  const { safeT } = useI18n();
  const searchParams = useSearchParams();
  const queryFromUrl = trimGlobalSearchQuery(searchParams.get("q"));
  const [value, setValue] = useState(queryFromUrl);

  useEffect(() => {
    setValue(queryFromUrl);
  }, [queryFromUrl]);

  return (
    <div className="border-b border-sam-border bg-[var(--sub-bg)]">
      {/* B-16: 밑줄·배경은 화면 전체 폭, 검색 줄은 헤더 제목과 같은 본문 열 (D2 · B-8 과 같은 방식, 휴대폰은 동일) */}
      <div className={APP_MAIN_COLUMN_CLASS}>
      <div className="flex h-12 items-center gap-2 px-4 py-1.5">
        <div className="min-w-0 flex-1">
          <SearchInputBar
            value={value}
            onChange={(next) => {
              setValue(next);
              onKeywordChange(next);
            }}
            onSubmit={submitSearch}
            placeholder={safeT("global_search_placeholder")}
          />
        </div>
      </div>
      </div>
    </div>
  );
}

function ChatKindSection({
  title,
  hits,
  query,
  onOpen,
}: {
  title: string;
  hits: GlobalSearchChatHit[];
  query: string;
  onOpen: (hit: GlobalSearchChatHit) => void;
}) {
  const { t } = useI18n();
  if (hits.length === 0) return null;
  return (
    <div className="space-y-1.5" data-global-search-chat-kind={hits[0]?.kind}>
      <h3 className="sam-text-body-secondary font-semibold text-sam-muted">{title}</h3>
      <ul className="space-y-1">
        {hits.map((hit) => (
          <li key={`${hit.kind}-${hit.room.id}`}>
            <button
              type="button"
              onClick={() => onOpen(hit)}
              className="flex w-full items-center gap-3 rounded-ui-rect border border-sam-border bg-sam-surface p-3 text-left active:scale-[0.98]"
            >
              <SamarketThumbnail
                src={hit.room.avatarUrl}
                size={44}
                roundedClassName="rounded-full"
                className="bg-sam-surface-muted"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate sam-text-body font-semibold text-sam-fg">
                    {/* 서버 대체 제목(「새 대화」·「그룹 N명」 등)은 보는 사람 언어로 — 언어 사후 검토 M2 */}
                    {hit.matchedField === "title" ? (
                      <SearchHighlightText text={resolveMessengerRoomDisplayTitle(hit.room, t)} query={query} />
                    ) : (
                      resolveMessengerRoomDisplayTitle(hit.room, t)
                    )}
                  </p>
                  <span className="shrink-0 rounded-full bg-sam-primary-soft px-1.5 py-0.5 sam-text-xxs text-sam-primary">
                    {getRoomTypeBadgeLabel(hit.room)}
                  </span>
                </div>
                {hit.preview ? (
                  <p className="mt-0.5 truncate sam-text-helper text-sam-muted">
                    {hit.matchedField !== "title" ? (
                      <SearchHighlightText text={hit.preview} query={query} />
                    ) : (
                      hit.preview
                    )}
                  </p>
                ) : null}
              </div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 칸 실패의 연결 복귀는 화면이 맡고, 칸 실패 화면은 앱 복귀만 받는다 */
const RECONNECT_TRIGGER_ONLY: readonly AppResumeTrigger[] = ["reconnect"];
const RESUME_TRIGGER_ONLY: readonly AppResumeTrigger[] = ["resume"];

export function GlobalSearchView() {
  const { t } = useI18n();
  const router = useRouter();
  /** `/search` 는 탭 숨김 경로 — 탭 여백 대신 safe 1회 (H-02, 실제 탭 마운트 기준) */
  const pathname = usePathname();
  const navOccupiesClearance = useBottomNavOccupiesClearance();
  const bodyBottomClearanceClass = resolveBodyBottomNavClearanceClass(
    pathname,
    navOccupiesClearance
  );
  const searchParams = useSearchParams();
  const setMainTier1Extras = useSetMainTier1ExtrasOptional();
  const queryFromUrl = trimGlobalSearchQuery(searchParams.get("q"));
  const { scope } = useTradeMarketplaceLocationHydrate();
  const { propsForCategoryId: tradeCompositionFor } = useTradeListCompositionMap();
  const locGate = useMemo(() => marketplaceLocationFetchGate(scope), [scope]);
  const domainFromUrl = searchParams.get("domain");
  const entryDomain = useMemo(() => resolveGlobalSearchEntryDomain(domainFromUrl), [domainFromUrl]);
  const domainOrder = useMemo(() => orderGlobalSearchDomains(entryDomain), [entryDomain]);
  const coordinatorRef = useRef(createGlobalSearchCoordinator());
  /** 채팅 검색 결과 문구 언어 — 검색 콜백 의존성을 늘리지 않으려고 ref 로 넘긴다(언어 재감사 2026-11-27) */
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const chatSearchT = useCallback((key: Parameters<typeof t>[0]) => tRef.current(key), []);
  const lastImmediateQueryRef = useRef<string | null>(null);
  const [keyword, setKeyword] = useState(queryFromUrl);
  const [recents, setRecents] = useState<GlobalRecentSearch[]>([]);
  const [communityStatus, setCommunityStatus] = useState<DomainLoad>("idle");
  const [tradeStatus, setTradeStatus] = useState<DomainLoad>("idle");
  const [deliveryStatus, setDeliveryStatus] = useState<DomainLoad>("idle");
  const [chatStatus, setChatStatus] = useState<DomainLoad>("idle");
  const [communityPosts, setCommunityPosts] = useState<CommunityFeedPostDTO[]>([]);
  const [tradePosts, setTradePosts] = useState<PostWithMeta[]>([]);
  /** 설계 §1-3 (재감사 S2): 관리자·판매자 숨김·삭제 방송 → 검색 결과에서도 그 카드를 뺀다(홈·카테고리와 같음) */
  useTradeListingVisibilityRemoval((postId) => setTradePosts((prev) => prev.filter((p) => p.id !== postId)));
  /** 목록 계약 §4 — 검색어와 일치하는 거래 글이 없어 나머지를 보여 주는 중 */
  const [deliveryStores, setDeliveryStores] = useState<DeliverySearchStore[]>([]);
  const [deliveryMenus, setDeliveryMenus] = useState<DeliverySearchMenu[]>([]);
  /** 디픽 재감사 2026-12-06 D1 — 검색 상단 광고 배너 (배달 구역 첫 매장 위) */
  const [deliveryBanner, setDeliveryBanner] = useState<SearchTopBannerSlide | null>(null);
  /** D18 — 매장 모집 중이면 배달 구역은 결과 대신 안내 한 줄 */
  const deliveryRecruiting = useGlobalSearchDeliveryRecruiting();
  const [chatHits, setChatHits] = useState<GlobalSearchChatHit[]>([]);

  const activeQuery = trimGlobalSearchQuery(keyword);
  const searchableQuery = isSearchableGlobalQuery(activeQuery);
  const showResults = searchableQuery;

  useEffect(() => {
    setKeyword(queryFromUrl);
  }, [queryFromUrl]);

  useEffect(() => {
    setRecents(getGlobalRecentSearches());
  }, []);

  const commitUrl = useCallback(
    (raw: string) => {
      const next = trimGlobalSearchQuery(raw);
      const href = globalSearchHref(next);
      router.replace(href, { scroll: false });
      if (next) setRecents(addGlobalRecentSearch(next));
    },
    [router]
  );

  const runSearch = useCallback(
    async (raw: string) => {
      const q = trimGlobalSearchQuery(raw);
      if (!q || !isSearchableGlobalQuery(q)) {
        coordinatorRef.current.cancel();
        setCommunityStatus("idle");
        setTradeStatus("idle");
        setDeliveryStatus("idle");
        setChatStatus("idle");
        setCommunityPosts([]);
        setTradePosts([]);
        setDeliveryStores([]);
        setDeliveryMenus([]);
        setDeliveryBanner(null);
        setChatHits([]);
        return;
      }
      const { signal, seq } = coordinatorRef.current.beginRequest();
      const coord = coordinatorRef.current;
      setCommunityStatus("loading");
      setTradeStatus("loading");
      setDeliveryStatus("loading");
      setChatStatus("loading");

      const settle = (requestSeq: number) => coord.isCurrent(requestSeq);

      void searchCommunityForGlobal(q, signal)
        .then((res) => {
          if (!settle(seq)) return;
          if (!res.ok) {
            setCommunityStatus("error");
            setCommunityPosts([]);
            return;
          }
          setCommunityPosts(res.posts);
          setCommunityStatus("ok");
        })
        .catch((e) => {
          if (e instanceof DOMException && e.name === "AbortError") return;
          if (!settle(seq)) return;
          setCommunityStatus("error");
          setCommunityPosts([]);
        });

      void searchTradeForGlobal(q, {
        signal,
        locationAll: locGate.locationAll === true,
        lguCityId: locGate.lguCityId ?? null,
        radiusKm: locGate.radiusKm ?? null,
        canFetch: locGate.canFetch,
      })
        .then((res) => {
          if (!settle(seq)) return;
          if (!res.ok) {
            setTradeStatus("error");
            setTradePosts([]);
            return;
          }
          setTradePosts(res.posts);
          setTradeStatus("ok");
        })
        .catch((e) => {
          if (e instanceof DOMException && e.name === "AbortError") return;
          if (!settle(seq)) return;
          setTradeStatus("error");
          setTradePosts([]);
        });

      void searchDeliveryForGlobal(q, signal)
        .then((res) => {
          if (!settle(seq)) return;
          if (!res.ok) {
            setDeliveryStatus("error");
            setDeliveryStores([]);
            setDeliveryMenus([]);
            setDeliveryBanner(null);
            return;
          }
          setDeliveryStores(res.stores);
          setDeliveryMenus(res.menus);
          setDeliveryBanner(res.searchTopBanner);
          setDeliveryStatus("ok");
        })
        .catch((e) => {
          if (e instanceof DOMException && e.name === "AbortError") return;
          if (!settle(seq)) return;
          setDeliveryStatus("error");
          setDeliveryStores([]);
          setDeliveryMenus([]);
          setDeliveryBanner(null);
        });

      void searchChatForGlobal(q, signal, chatSearchT)
        .then((res) => {
          if (!settle(seq)) return;
          if (!res.ok) {
            setChatStatus("error");
            setChatHits([]);
            return;
          }
          setChatHits(res.hits);
          setChatStatus("ok");
        })
        .catch((e) => {
          if (e instanceof DOMException && e.name === "AbortError") return;
          if (!settle(seq)) return;
          setChatStatus("error");
          setChatHits([]);
        });
    },
    [locGate, chatSearchT]
  );

  const submitSearch = useCallback(
    (raw: string) => {
      coordinatorRef.current.cancel();
      const next = trimGlobalSearchQuery(raw);
      if (!next || !isSearchableGlobalQuery(next)) return;
      lastImmediateQueryRef.current = next;
      setKeyword(next);
      commitUrl(next);
      void runSearch(next);
    },
    [commitUrl, runSearch]
  );

  useEffect(() => {
    beginGlobalSearchCloseSession();
  }, []);

  const closeSearch = useCallback(() => {
    closeGlobalSearch(router);
  }, [router]);

  useEffect(() => {
    const q = trimGlobalSearchQuery(keyword);
    if (q && lastImmediateQueryRef.current === q) {
      lastImmediateQueryRef.current = null;
      return;
    }
    lastImmediateQueryRef.current = null;
    if (!q || !isSearchableGlobalQuery(q)) {
      coordinatorRef.current.cancel();
      setCommunityStatus("idle");
      setTradeStatus("idle");
      setDeliveryStatus("idle");
      setChatStatus("idle");
      setCommunityPosts([]);
      setTradePosts([]);
      setDeliveryStores([]);
      setDeliveryMenus([]);
      setDeliveryBanner(null);
      setChatHits([]);
      return;
    }
    coordinatorRef.current.schedule(() => {
      void runSearch(q);
    });
    return () => {
      coordinatorRef.current.cancel();
    };
  }, [keyword, runSearch]);

  useEffect(() => {
    if (tradeStatus === "ok" && activeQuery) {
      rememberTradeListReturnHref(globalSearchHref(activeQuery));
    }
  }, [tradeStatus, activeQuery, tradePosts.length]);

  useEffect(() => {
    if (!setMainTier1Extras) return;
    setMainTier1Extras({
      stickyBelow: (
        <GlobalSearchStickyInput onKeywordChange={setKeyword} submitSearch={submitSearch} />
      ),
      tier1: {
        showHubQuickActions: false,
        preferHistoryBack: false,
        leftSlot: <GlobalSearchHeaderBackButton onClose={closeSearch} />,
        rightSlot: <GlobalSearchCloseButton onClose={closeSearch} />,
      },
    });
    return () => setMainTier1Extras(null);
  }, [setMainTier1Extras, submitSearch, closeSearch]);

  const originHref = globalSearchHref(activeQuery);
  const marketSearchHref = useMemo(() => {
    const params = new URLSearchParams();
    params.set("q", activeQuery);
    appendMarketplaceLocationSearchParams(params, {
      locationAll: locGate.locationAll === true,
      lguCityId: locGate.lguCityId ?? null,
      radiusKm: locGate.radiusKm ?? null,
    });
    return `/market?${params.toString()}`;
  }, [activeQuery, locGate.locationAll, locGate.lguCityId, locGate.radiusKm]);
  const originSearch = activeQuery ? `?q=${encodeURIComponent(activeQuery)}` : "";

  const onClickStore = useCallback(
    (slug: string) => {
      const s = slug.trim();
      if (!s) return;
      markStoreDetailListSeedNavigation(s);
      navigateToDeliveryStoreCard(router, {
        storeSlug: s,
        pathname: "/search",
        search: originSearch,
        originHrefOverride: originHref,
        originSurfaceOverride: "SEARCH",
        saveScroll: false,
      });
    },
    [router, originHref, originSearch]
  );

  const onClickMenu = useCallback(
    (menu: DeliverySearchMenu) => {
      const slug = menu.store_slug?.trim();
      if (!slug || !menu.id) return;
      markStoreDetailListSeedNavigation(slug);
      navigateToDeliveryStoreProduct(router, {
        storeSlug: slug,
        productId: menu.id,
        childMode: "focusProduct",
        pathname: "/search",
        search: originSearch,
        originHrefOverride: originHref,
        originSurfaceOverride: "SEARCH",
        saveScroll: false,
      });
    },
    [router, originHref, originSearch]
  );

  const onOpenChat = useCallback(
    (hit: GlobalSearchChatHit) => {
      void runCommunityMessengerRoomForwardNavigation({
        router,
        roomId: hit.room.id,
        listSource: hit.listSource,
        fromEntryOrigin: null,
        viewerUserId: getViewerUserId(),
        roomForPrime: hit.room,
        returnHrefOverride: originHref,
      });
    },
    [router, originHref]
  );

  const retryDomain = useCallback(
    (domain: "community" | "trade" | "delivery" | "chat"): Promise<void> => {
      const q = activeQuery;
      if (!q || !isSearchableGlobalQuery(q)) return Promise.resolve();
      if (domain === "community") {
        setCommunityStatus("loading");
        return searchCommunityForGlobal(q, new AbortController().signal)
          .then((res) => {
            if (!res.ok) {
              setCommunityStatus("error");
              return;
            }
            setCommunityPosts(res.posts);
            setCommunityStatus("ok");
          })
          .catch(() => setCommunityStatus("error"));
      }
      if (domain === "trade") {
        setTradeStatus("loading");
        return searchTradeForGlobal(q, {
          signal: new AbortController().signal,
          locationAll: locGate.locationAll === true,
          lguCityId: locGate.lguCityId ?? null,
          radiusKm: locGate.radiusKm ?? null,
          canFetch: locGate.canFetch,
        })
          .then((res) => {
            if (!res.ok) {
              setTradeStatus("error");
              return;
            }
            setTradePosts(res.posts);
            setTradeStatus("ok");
          })
          .catch(() => setTradeStatus("error"));
      }
      if (domain === "delivery") {
        setDeliveryStatus("loading");
        return searchDeliveryForGlobal(q, new AbortController().signal)
          .then((res) => {
            if (!res.ok) {
              setDeliveryStatus("error");
              return;
            }
            setDeliveryStores(res.stores);
            setDeliveryMenus(res.menus);
            setDeliveryBanner(res.searchTopBanner);
            setDeliveryStatus("ok");
          })
          .catch(() => setDeliveryStatus("error"));
      }
      setChatStatus("loading");
      return searchChatForGlobal(q, new AbortController().signal, chatSearchT)
        .then((res) => {
          if (!res.ok) {
            setChatStatus("error");
            return;
          }
          setChatHits(res.hits);
          setChatStatus("ok");
        })
        .catch(() => setChatStatus("error"));
    },
    [activeQuery, locGate, chatSearchT]
  );

  const chatByKind = useMemo(() => {
    const groups: Record<GlobalSearchChatKind, GlobalSearchChatHit[]> = {
      direct: [],
      group: [],
      trade: [],
      order: [],
    };
    for (const hit of chatHits) groups[hit.kind].push(hit);
    return groups;
  }, [chatHits]);

  const anyHits =
    communityPosts.length > 0 ||
    tradePosts.length > 0 ||
    deliveryStores.length > 0 ||
    deliveryMenus.length > 0 ||
    chatHits.length > 0;
  const anyError =
    communityStatus === "error" ||
    tradeStatus === "error" ||
    deliveryStatus === "error" ||
    chatStatus === "error";
  const allSettled = [communityStatus, tradeStatus, deliveryStatus, chatStatus].every(
    (s) => s === "ok" || s === "error"
  );
  const globalEmpty = showResults && allSettled && !anyHits && !anyError;
  /**
   * 실패 화면은 검색 결과 전체에 1개 — 모든 칸이 끝났는데 보일 결과가 없고 실패한 칸이 있을 때만.
   * 다른 칸에 결과가 있으면 실패한 칸은 끊김 때 접고(칸마다 「다시 시도」가 쌓이지 않게 · network-error-ui-ssot §7-23),
   * 연결 정상(서버 실패)일 때는 칸 자리에 작은 실패 화면(`renderFailedDomain`).
   */
  const searchFailedWhole = showResults && allSettled && !anyHits && anyError;
  const retryFailedDomains = useCallback(() => {
    const failed: Array<"community" | "trade" | "delivery" | "chat"> = [];
    if (communityStatus === "error") failed.push("community");
    if (tradeStatus === "error") failed.push("trade");
    if (deliveryStatus === "error") failed.push("delivery");
    if (chatStatus === "error") failed.push("chat");
    return Promise.all(failed.map((d) => retryDomain(d)));
  }, [communityStatus, tradeStatus, deliveryStatus, chatStatus, retryDomain]);

  /**
   * 실패한 칸 — 하단 띠가 연결 문제를 보일 때 접고(연결 문제로 접힌 칸은 다시 읽기가 시작될 때까지 접힌 채 · `useFailureCollapsed`),
   * 연결이 정상인데 실패(서버 500 등)면 띠가 안 뜨므로 칸 자리에 작은 실패 화면(재감사 낮음 5).
   * 접힌 칸의 연결 복귀 다시 읽기는 이 화면이 1번 맡는다(접힌 칸은 실패 화면이 없어 신호를 못 받으므로 · 재감사) — 보이는 칸 실패 화면은 앱 복귀만.
   * 결과 전체 실패 화면 1개(`searchFailedWhole`)는 그 화면이 연결·앱 복귀를 모두 맡는다.
   */
  const communityCollapsed = useFailureCollapsed(communityStatus === "error");
  const tradeCollapsed = useFailureCollapsed(tradeStatus === "error");
  const deliveryCollapsed = useFailureCollapsed(deliveryStatus === "error");
  const chatCollapsed = useFailureCollapsed(chatStatus === "error");
  const collapsedByDomain = { community: communityCollapsed, trade: tradeCollapsed, delivery: deliveryCollapsed, chat: chatCollapsed };
  const collapsedRef = useRef(collapsedByDomain);
  useLayoutEffect(() => {
    collapsedRef.current = collapsedByDomain;
  });
  /** 접힌 칸만 — 보이는 칸 실패 화면(앱 복귀 전용)과 같은 실행에서 겹쳐 같은 칸을 두 번 읽지 않게(재감사 낮음 2) */
  const retryCollapsedDomains = useCallback(() => {
    const now = collapsedRef.current;
    const domains = (Object.keys(now) as Array<keyof typeof now>).filter((d) => now[d]);
    return Promise.all(domains.map((d) => retryDomain(d)));
  }, [retryDomain]);
  const anyCollapsed = communityCollapsed || tradeCollapsed || deliveryCollapsed || chatCollapsed;
  useRetryOnReconnect("global-search-collapsed-domains", anyCollapsed && !searchFailedWhole, retryCollapsedDomains, RECONNECT_TRIGGER_ONLY);
  const renderFailedDomain = (
    domain: "community" | "trade" | "delivery" | "chat",
    titleKey: "global_search_section_community" | "global_search_section_trade" | "global_search_section_delivery_store" | "global_search_section_chat"
  ) => {
    if (collapsedByDomain[domain]) return null;
    return (
      <section key={domain} data-global-search-section={domain} data-global-search-section-failed="" className="space-y-2">
        <h2 className="sam-text-body-secondary font-semibold text-sam-fg">{t(titleKey)}</h2>
        <LoadFailureState
          compact
          onRetry={() => retryDomain(domain)}
          autoRetryTriggers={RESUME_TRIGGER_ONLY}
          testId={`global-search-${domain}-load-failure`}
        />
      </section>
    );
  };

  const renderDomain = (domain: GlobalSearchEntryDomain) => {
    if (domain === "community") {
      if (communityStatus === "loading") {
        return (
          <section key="community" data-global-search-section="community" className="space-y-2">
            <h2 className="sam-text-body-secondary font-semibold text-sam-fg">{t("global_search_section_community")}</h2>
            <p className="sam-text-body text-sam-muted">{t("global_search_searching")}</p>
          </section>
        );
      }
      // 실패한 칸: 연결 문제면 접고, 정상이면 칸 실패 화면 — 결과가 하나도 없으면 화면 전체 실패 1개(searchFailedWhole)
      if (communityStatus === "error") return renderFailedDomain("community", "global_search_section_community");
      if (communityPosts.length === 0) return null;
      return (
        <section key="community" data-global-search-section="community" className="space-y-2">
          <h2 className="sam-text-body-secondary font-semibold text-sam-fg">{t("global_search_section_community")}</h2>
          <ul className="space-y-2">
            {communityPosts.map((post) => (
              <li key={post.id}>
                <CommunityPostCard post={post} highlightQuery={activeQuery} />
              </li>
            ))}
          </ul>
        </section>
      );
    }

    if (domain === "trade") {
      if (tradeStatus === "loading") {
        return (
          <section key="trade" data-global-search-section="trade" className="space-y-2">
            <h2 className="sam-text-body-secondary font-semibold text-sam-fg">{t("global_search_section_trade")}</h2>
            <p className="sam-text-body text-sam-muted">{t("global_search_searching")}</p>
          </section>
        );
      }
      // 실패한 칸: 연결 문제면 접고, 정상이면 칸 실패 화면 — 결과가 하나도 없으면 화면 전체 실패 1개(searchFailedWhole)
      if (tradeStatus === "error") return renderFailedDomain("trade", "global_search_section_trade");
      if (tradePosts.length === 0) return null;
      return (
        <section key="trade" data-global-search-section="trade" className="space-y-2">
          <h2 className="sam-text-body-secondary font-semibold text-sam-fg">{t("global_search_section_trade")}</h2>
          {/* 재설계 4-1-4: 일치하는 거래 글만 · 거래 목록과 같은 카드(가격 언어·배지·지역 줄 동일) */}
          <ul className="space-y-2" data-global-search-trade-list="match-only">
            {tradePosts.map((post) => {
              const composition = tradeCompositionFor(post.category_id);
              return (
                <li key={post.id} className="min-w-0">
                  <PostCard
                    post={post}
                    skinKey={composition?.skinKey}
                    categorySlug={composition?.categorySlug}
                    fieldComposition={composition?.fieldComposition}
                  />
                </li>
              );
            })}
          </ul>
          {/* 거래 전용 검색면(`/market?q=` — 지역·거리·가격·상태·카테고리 필터, 더보기) — TM-11 */}
          <Link
            href={marketSearchHref}
            className="inline-flex sam-text-body font-semibold text-sam-primary active:opacity-70"
          >
            {t("global_search_trade_more")}
          </Link>
        </section>
      );
    }

    if (domain === "delivery") {
      if (deliveryStatus === "loading") {
        return (
          <section key="delivery" data-global-search-section="delivery" className="space-y-2">
            <h2 className="sam-text-body-secondary font-semibold text-sam-fg">{t("global_search_section_delivery_store")}</h2>
            <p className="sam-text-body text-sam-muted">{t("global_search_searching")}</p>
          </section>
        );
      }
      // 실패한 칸: 연결 문제면 접고, 정상이면 칸 실패 화면 — 결과가 하나도 없으면 화면 전체 실패 1개(searchFailedWhole)
      if (deliveryStatus === "error") return renderFailedDomain("delivery", "global_search_section_delivery_store");
      if (deliveryStores.length === 0 && deliveryMenus.length === 0) return null;
      if (deliveryRecruiting) {
        return (
          <section key="delivery" data-global-search-section="delivery-recruiting" className="space-y-2">
            <h2 className="sam-text-body-secondary font-semibold text-sam-fg">{t("global_search_section_delivery_store")}</h2>
            <p className="sam-text-body text-sam-muted">{t("delivery_recruiting_ribbon")}</p>
          </section>
        );
      }
      return (
        <div key="delivery" className="space-y-6">
          {deliveryStores.length > 0 ? (
            <section data-global-search-section="delivery-store" className="space-y-2">
              <h2 className="sam-text-body-secondary font-semibold text-sam-fg">
                {t("global_search_section_delivery_store")}
              </h2>
              <DeliverySearchTopBanner banner={deliveryBanner} storeCount={deliveryStores.length} />
              <ul className="space-y-2">
                {deliveryStores.map((s) => {
                  const outOfRangeLabel = formatStoreCardOutOfRangeLabel({
                    distanceOutOfRange: s.distanceOutOfRange === true,
                    maxDeliveryDistanceKm: s.maxDeliveryDistanceKm,
                    labelWithMax: (km) => t("store_delivery_distance_out_of_range_with_max", { km }),
                    labelGeneric: t("store_delivery_distance_out_of_range"),
                  });
                  const storeMatch = matchDeliveryStoreGlobalSearch(s, activeQuery);
                  const descSnippet =
                    storeMatch.matchedField === "description"
                      ? buildMatchedSnippet(s.description ?? "", activeQuery)
                      : null;
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => onClickStore(s.slug)}
                        className="flex w-full items-center gap-3 rounded-ui-rect border border-sam-border bg-sam-surface p-3 text-left active:scale-[0.98]"
                      >
                        <SamarketThumbnail
                          src={s.profile_image_url}
                          size={48}
                          roundedClassName="rounded-ui-rect"
                          className="bg-sam-surface-muted"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate sam-text-body font-semibold text-sam-fg">
                            {storeMatch.matchedField === "store_name" ? (
                              <SearchHighlightText text={s.store_name} query={activeQuery} />
                            ) : (
                              s.store_name
                            )}
                          </p>
                          <StoreSampleStoreBadge isSampleStore={s.isSampleStore} className="mt-1" />
                          {descSnippet ? (
                            <p className="mt-0.5 line-clamp-1 sam-text-body text-sam-muted">
                              <SearchHighlightText text={descSnippet} query={activeQuery} />
                            </p>
                          ) : s.description ? (
                            <p className="mt-0.5 line-clamp-1 sam-text-body text-sam-muted">{s.description}</p>
                          ) : null}
                          {outOfRangeLabel ? (
                            <p className="mt-1 sam-text-helper font-semibold text-sam-warning">{outOfRangeLabel}</p>
                          ) : null}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          {deliveryMenus.length > 0 ? (
            <section data-global-search-section="delivery-menu" className="space-y-2">
              <h2 className="sam-text-body-secondary font-semibold text-sam-fg">
                {t("global_search_section_delivery_menu")}
              </h2>
              <ul className="space-y-2">
                {deliveryMenus.map((m) => {
                  const menuMatch = matchDeliveryMenuGlobalSearch(m, activeQuery);
                  const summarySnippet =
                    menuMatch.matchedField === "summary"
                      ? buildMatchedSnippet(m.summary ?? "", activeQuery)
                      : null;
                  return (
                    <li key={m.id}>
                      <button
                        type="button"
                        onClick={() => onClickMenu(m)}
                        className="flex w-full items-center gap-3 rounded-ui-rect border border-sam-border bg-sam-surface p-3 text-left active:scale-[0.98]"
                      >
                        <SamarketThumbnail
                          src={m.thumbnail_url}
                          size={48}
                          roundedClassName="rounded-ui-rect"
                          className="bg-sam-surface-muted"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate sam-text-body font-semibold text-sam-fg">
                            {menuMatch.matchedField === "title" ? (
                              <SearchHighlightText text={m.title} query={activeQuery} />
                            ) : (
                              m.title
                            )}
                          </p>
                          {summarySnippet ? (
                            <p className="mt-0.5 truncate sam-text-body text-sam-muted">
                              <SearchHighlightText text={summarySnippet} query={activeQuery} />
                            </p>
                          ) : (
                            <p className="mt-0.5 truncate sam-text-body text-sam-muted">{m.store_name}</p>
                          )}
                          <StoreSampleStoreBadge isSampleStore={m.isSampleStore} className="mt-1" />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>
      );
    }

    if (chatStatus === "loading") {
      return (
        <section key="chat" data-global-search-section="chat" className="space-y-2">
          <h2 className="sam-text-body-secondary font-semibold text-sam-fg">{t("global_search_section_chat")}</h2>
          <p className="sam-text-body text-sam-muted">{t("global_search_searching")}</p>
        </section>
      );
    }
    if (chatStatus === "error") return renderFailedDomain("chat", "global_search_section_chat");
    if (chatHits.length === 0) return null;
    return (
      <section key="chat" data-global-search-section="chat" className="space-y-4">
        <h2 className="sam-text-body-secondary font-semibold text-sam-fg">{t("global_search_section_chat")}</h2>
        <ChatKindSection title={t("global_search_section_chat_direct")} hits={chatByKind.direct} query={activeQuery} onOpen={onOpenChat} />
        <ChatKindSection title={t("global_search_section_chat_group")} hits={chatByKind.group} query={activeQuery} onOpen={onOpenChat} />
        <ChatKindSection title={t("global_search_section_chat_trade")} hits={chatByKind.trade} query={activeQuery} onOpen={onOpenChat} />
        <ChatKindSection title={t("global_search_section_chat_order")} hits={chatByKind.order} query={activeQuery} onOpen={onOpenChat} />
      </section>
    );
  };

  return (
    <div
      className={`mx-auto max-w-lg ${bodyBottomClearanceClass}`}
      data-global-search="true"
      data-global-search-entry-domain={entryDomain ?? "canonical"}
    >
      {!showResults ? (
        <div className="space-y-3 px-4 py-4">
          <h2 className="sam-text-body-secondary font-semibold text-sam-muted">{t("global_search_recent")}</h2>
          {recents.length === 0 ? (
            <p className="sam-text-body text-sam-muted">{t("global_search_recent_empty")}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {recents.map((item) => (
                <span key={item.keyword} className="inline-flex items-center gap-1 rounded-full border border-sam-border bg-sam-surface px-3 py-1.5">
                  <button
                    type="button"
                    className="sam-text-body-secondary text-sam-fg"
                    onClick={() => {
                      submitSearch(item.keyword);
                    }}
                  >
                    {item.keyword}
                  </button>
                  <button
                    type="button"
                    className="sam-text-helper text-sam-muted"
                    aria-label={t("nav_close")}
                    onClick={() => setRecents(removeGlobalRecentSearch(item.keyword))}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6 px-4 py-4" data-global-search-domain-order={domainOrder.join(",")}>
          {globalEmpty ? (
            <div className="py-10 text-center">
              <p className="sam-text-body font-semibold text-sam-fg">{t("global_search_empty_title")}</p>
              <p className="mt-1 sam-text-body text-sam-muted">{t("global_search_empty_hint")}</p>
            </div>
          ) : null}
          {searchFailedWhole ? (
            <LoadFailureState onRetry={retryFailedDomains} testId="global-search-load-failure" />
          ) : (
            domainOrder.map((domain) => renderDomain(domain))
          )}
        </div>
      )}
    </div>
  );
}
