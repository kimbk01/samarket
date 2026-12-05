import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isSafeCommunityReturnHref, resolveCommunityDetailBackHref, writeCommunityPostEntryOrigin } from "@/lib/community/community-post-entry-nav";
import { isDeliveryListScrollRoute } from "@/lib/dibay/delivery-list-scroll-restore";
import { peekTradeListReturnHref, rememberTradeListReturnHref } from "@/lib/trade/location/trade-list-return-href";
import { resolveMainTier1Subpage } from "@/lib/layout/resolve-main-tier1";
import { buildPhilifeNeighborhoodFeedClientUrl } from "@/lib/philife/neighborhood-feed-client-url";
import { sanitizeCommunityKeywordQuery, communityPostTextMatchesKeyword } from "@/lib/community-feed/hashtag-discovery";

const root = resolve(process.cwd());
function read(rel: string): string {
  return readFileSync(resolve(root, rel), "utf8");
}

describe("global search entry, adapters, back", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    });
    vi.stubGlobal("window", {
      location: { pathname: "/search", search: "?q=치킨", origin: "https://samarket.local" },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hub magnifiers go to /search and SearchPageClient mounts GlobalSearchView", () => {
    expect(read("app/(main)/search/SearchPageClient.tsx")).toContain("GlobalSearchView");
    // 옛 SearchView 는 2026-11-12 D3 에서 삭제 — 문자열 import 모양을 피해 정규식으로 재유입만 막는다 (verify:deploy-imports)
    expect(read("app/(main)/search/SearchPageClient.tsx")).not.toMatch(/from ["']@\/components\/search\/SearchView["']/);
    expect(read("components/layout/RegionBarMainHubTier1.tsx")).toContain("openGlobalSearchFromHere");
    expect(read("components/stores/home/hub/StoresConsumerHeaderActions.tsx")).toContain("openGlobalSearchFromHere");
    expect(read("components/stores/home/hub/StoresHomeHeaderChrome.tsx")).not.toContain("StoresHomeSearchModal");
    /** 채팅 돋보기는 채팅 안 검색 하위 화면(채팅 시안 4판 「8」) — 앱 전체 검색(/search) 아님 */
    expect(read("components/community-messenger/CommunityMessengerHome.tsx")).not.toContain("openGlobalSearchFromHere");
  });

  it("keeps domain sections and existing CTA helpers", () => {
    const view = read("components/search/global/GlobalSearchView.tsx");
    expect(view).toContain('data-global-search-section="community"');
    expect(view).toContain('data-global-search-section="trade"');
    expect(view).toContain('data-global-search-section="delivery-store"');
    expect(view).toContain('data-global-search-section="delivery-menu"');
    expect(view).toContain('data-global-search-section="chat"');
    expect(view).toContain("CommunityCard");
    expect(view).not.toContain("CommunityPostCard");
    expect(view).toContain("PostCard");
    expect(view).toContain("navigateToDeliveryStoreCard");
    expect(view).toContain("navigateToDeliveryStoreProduct");
    expect(view).toContain("runCommunityMessengerRoomForwardNavigation");
    expect(view).toContain("originHrefOverride");
    expect(view).toContain("returnHrefOverride");
    expect(view).not.toContain("href={`/philife/");
    expect(view).toContain("onSubmit={submitSearch}");
    expect(view).toContain("submitSearch(item.keyword)");
    expect(view).not.toMatch(/onSubmit=\{\(k\) =>/);
    expect(read("components/search/SearchInputBar.tsx")).toContain('type="search"');
    expect(read("components/search/SearchInputBar.tsx")).not.toContain("onCompositionStart");
    expect(read("components/search/SearchInputBar.tsx")).not.toContain("onCompositionEnd");
    expect(read("components/search/SearchInputBar.tsx")).not.toContain("onCompositionUpdate");
  });

  it("neighborhood-feed q is additive keyword, not a new engine", () => {
    expect(sanitizeCommunityKeywordQuery("  치킨  ")).toBe("치킨");
    expect(communityPostTextMatchesKeyword({ title: "오늘 치킨", content: "", summary: "" }, "치킨")).toBe(true);
    expect(communityPostTextMatchesKeyword({ title: "분식", content: "", summary: "" }, "치킨")).toBe(false);
    expect(buildPhilifeNeighborhoodFeedClientUrl({ globalFeed: true, q: "치킨", limit: 10 })).toContain("q=%EC%B9%98%ED%82%A8");
    const route = read("app/api/community/neighborhood-feed/route.ts");
    expect(route).toContain("sanitizeCommunityKeywordQuery");
    expect(route).toContain("q: keywordQ || undefined");
  });

  it("trade adapter uses match-only /api/search/trade and does not reuse CUT C home discovery", () => {
    const adapter = read("lib/search/global/adapters/trade-search-adapter.ts");
    expect(adapter).toContain("GLOBAL_SEARCH_TRADE_API_PATH");
    expect(adapter).toContain("sanitizeMarketplaceQueryText");
    expect(adapter).not.toContain("getPostsForHome");
    expect(adapter).not.toContain("/api/philife/posts");
    expect(adapter).not.toContain("search-candidate-expansion");
  });

  it("delivery adapter calls existing search API only", () => {
    const adapter = read("lib/search/global/adapters/delivery-search-adapter.ts");
    expect(adapter).toContain("/api/stores/search");
    expect(adapter).not.toContain("searchDeliveryDomain");
  });

  it("allows /search restore on community, trade persist, and delivery scroll", () => {
    expect(isSafeCommunityReturnHref("/search?q=치킨")).toBe(true);
    expect(isSafeCommunityReturnHref("/admin")).toBe(false);
    const postId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    writeCommunityPostEntryOrigin({ postId, originHref: "/search?q=치킨", scrollY: 80 });
    expect(resolveCommunityDetailBackHref({ postId })).toBe("/search?q=치킨");
    rememberTradeListReturnHref("/search?q=치킨");
    expect(peekTradeListReturnHref()).toBe("/search?q=치킨");
    rememberTradeListReturnHref("/market?location=all");
    expect(peekTradeListReturnHref()).toBe("/market?location=all");
    expect(isDeliveryListScrollRoute("/search?q=치킨")).toBe(true);
    expect(read("lib/navigation/resolve-dibay-back-target.ts")).not.toContain("global-search");
  });

  it("search chrome title is global search without history-back /market fallback", () => {
    const resolved = resolveMainTier1Subpage("/search");
    expect(resolved?.titleText).toBe("global_search_title");
    expect(resolved?.preferHistoryBack).toBe(false);
    expect(resolved?.showHubQuickActions).toBe(false);
    expect(resolved?.backHref).toBe("/philife");
  });
});
