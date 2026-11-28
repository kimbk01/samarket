import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveMainTier1Subpage } from "@/lib/layout/resolve-main-tier1";
import { isTradeMarketAllRouteActive } from "@/lib/categories/tradeMarketPath";
import { buildTradeMarketFeedHref } from "@/lib/trade/tabs/trade-market-feed-href";
import { tradeMessages } from "@/lib/i18n/catalog/trade";

function read(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

describe("Marketplace UI-1 HOME chrome", () => {
  it("canonical all-feed is existing /market with no category", () => {
    expect(buildTradeMarketFeedHref()).toBe("/market");
    expect(isTradeMarketAllRouteActive("/market", "")).toBe(true);
    expect(isTradeMarketAllRouteActive("/market", "used-car")).toBe(false);
  });

  it("라운지 머리글 5판 (Owner 「5판대로 구현」 2026-11-28): 1단 = LOUNGE · 2단 = 정보 공유·마켓·모임 · 3단 = 각 메뉴의 지금 줄", () => {
    expect(tradeMessages.ko.marketplace_home_title).toBe("DIBAY MARKET");
    const header = read("components/layout/RegionBarMainHubTier1.tsx");
    expect(header).not.toContain("CommunityTradeTitleSwitch");
    /** 1단 제목 = 하단 메뉴 이름 LOUNGE (2단과 같은 말 반복 방지 · telRING 1단 = telRING 과 같은 규칙) */
    expect(header).toContain('const LOUNGE_TIER1_TITLE_KEY = "nav.community" as const;');
    expect(header).toContain("title={t(LOUNGE_TIER1_TITLE_KEY)}");
    expect(header).not.toContain('t("marketplace_home_title")');
    /** 거래 지역 = 1단 제목 뒤 「· 동네 ⌄」 그대로 */
    expect(header).toContain('<TradeHeaderLocationPinButton placement="title" />');
    expect(read("components/trade/TradePrimaryTabs.tsx")).toContain("locationInTitle ? null : <TradeHeaderLocationPinButton");
    /** 2단(전환 줄)이 3단(각 메뉴 줄) 위 */
    const sticky = read("components/layout/AppStickyHeader.tsx");
    expect(sticky).toContain('<CommunityTradeSwitchRow active="trade" />');
    expect(sticky.indexOf('<CommunityTradeSwitchRow active="trade" />')).toBeLessThan(sticky.indexOf("<TradePrimaryTabs"));
    const feed = read("components/community/CommunityFeed.tsx");
    expect(feed).toContain('<CommunityTradeSwitchRow active="community" />');
    expect(feed.indexOf("<CommunityTradeSwitchRow")).toBeLessThan(feed.indexOf("ref={topicTablistRef}"));
    const moim = read("components/moim/MoimTabHome.tsx");
    expect(moim.indexOf('<CommunityTradeSwitchRow active="moim" />')).toBeLessThan(moim.indexOf("data-moim-category-tabs"));
    /** 2단 모양 = telRING 2차 메뉴 버튼 묶음과 같은 값, 태블릿·컴퓨터 최대 454px 왼쪽 정렬 */
    const sw = read("components/layout/CommunityTradeTitleSwitch.tsx");
    expect(sw).toContain("data-dibay-lounge-service-tabs");
    const css = read("app/dibay-chrome-ssot.css");
    expect(css).toContain('[data-dibay-tab-tier="section"][data-dibay-lounge-service-tabs] {\n  --dibay-secondary-tab-row-h: 54px;');
    expect(css).toMatch(/\[data-dibay-lounge-service-tabs\] \.dibay-secondary-tabs \{[^}]*max-width: 454px;[^}]*border: 1px solid #cfdcef;/);
    expect(css).toMatch(/\[data-dibay-lounge-service-tabs\]\[data-dibay-nav\]\[data-dibay-tab-align\] \.dibay-secondary-tabs > \.dibay-secondary-tab\.dibay-secondary-tab:is\(\[aria-selected="true"\], \.dibay-secondary-tab--active\) \{[^}]*background: #296044;/);
    /** 3단 내용은 지금 그대로 — 마켓 판매·둘러보기·지역·카테고리, 3단 탭 왼쪽 정렬 */
    const tabs = read("components/trade/TradePrimaryTabs.tsx");
    expect(tabs).toContain('data-dibay-tab-align="start"');
    expect(tabs).toContain('data-marketplace-tab="sell"');
    expect(tabs).toContain('data-marketplace-tab="categories"');
    expect(feed).toContain('data-dibay-tab-align="start"');
    /** 정보 공유 「최신순⌄」(= 전체) 칸 = 옆 칸과 같은 밑줄 */
    expect(feed).toContain("data-dibay-tab-leading-underline");
    expect(css).toContain('[data-dibay-tab-tier="section"] .dibay-secondary-tab[data-dibay-tab-leading-underline]::after {');
  });

  it("2단 탭이 늦게 붙어도 본문이 밀려 내려가지 않는다 — 같은 크기 자리 미리 그림 (Owner 「3건 수정」 2026-11-12 · 5판 순서)", () => {
    const sticky = read("components/layout/AppStickyHeader.tsx");
    expect(sticky).toMatch(/loading: \(\) => <DibaySecondaryTabRowSkeleton bordered \/>/);
    expect(sticky).toContain('dividerBelow={communityTradeSwitchHub === "trade"}');
    /** 커뮤니티·모임: 피드가 2단·3단을 넘기기 전 첫 화면부터 같은 자리 — 2단 전환 줄 + 3단 자리 */
    expect(sticky).toMatch(/stickyBelow \?\?[\s\S]*communityTradeSwitchHub === "community"[\s\S]*<CommunityTradeSwitchRow active=\{communityTradeSwitchHub\} \/>[\s\S]*<DibaySecondaryTabRowSkeleton bordered \/>/);
    const tabs = read("components/trade/TradePrimaryTabs.tsx");
    expect(tabs).toContain("<DibaySecondaryTabRowSkeleton bordered={!embedInAppHeader || dividerBelow} />");
    const chrome = read("components/trade/MarketplaceHomeEntryChrome.tsx");
    expect(chrome).not.toMatch(/pb-2|pt-0\.5/);
  });

  it("HOME magnifier opens trade-only search (재설계 4-1); in-page /market?q= loader remains", () => {
    const chrome = read("components/trade/MarketplaceHomeEntryChrome.tsx");
    expect(chrome).not.toContain("TradeHeaderLocationPinButton");
    const header = read("components/layout/RegionBarMainHubTier1.tsx");
    expect(header).toContain("openGlobalSearchFromHere");
    expect(header).toContain("buildTradeSearchEntryHref");
    expect(header).toContain("data-trade-search-open");
    expect(header).not.toContain("sanitizeMarketplaceQueryText");
    const tabs = read("components/trade/TradePrimaryTabs.tsx");
    expect(tabs).not.toContain("data-marketplace-sell-cta");
    /** 거래 E (Owner 2026-10-28 「판매 하기부분을 넣으면 안되는 부분」): 헤더에 판매 CTA 없음 — 판매는 탭 줄 「판매」 탭 */
    expect(header).not.toContain('"/market/sell"');
    expect(header).not.toContain("data-marketplace-sell-cta");
    expect(tabs).toContain('data-marketplace-tab="sell"');
    const sticky = read("components/layout/AppStickyHeader.tsx");
    expect(sticky).toContain("MarketplaceHomeEntryChrome");
    const home = read("components/home/HomeProductList.tsx");
    expect(home).toContain("q,");
  });

  it("topic row is 전체 + 필터, no 최신순", () => {
    const tabs = read("components/trade/TradePrimaryTabs.tsx");
    expect(tabs).not.toContain("allSortChip");
    expect(tabs).toContain("marketplace_filter_button");
    expect(tabs).toContain("data-marketplace-filter");
    expect(tabs).toContain("MarketFilterSheet");
  });

  it("search close fallback is Community home; write still returns to Marketplace HOME", () => {
    expect(resolveMainTier1Subpage("/search")?.backHref).toBe("/philife");
    expect(resolveMainTier1Subpage("/write")?.backHref).toBe("/market");
  });

  it("sell hub excludes marketplace browse tab row chrome; tab row = 판매·둘러보기·지역·카테고리 | 📍", () => {
    const sticky = read("components/layout/AppStickyHeader.tsx");
    expect(sticky).toContain('pathNoQueryForSurface !== "/market/sell"');
    const tabs = read("components/trade/TradePrimaryTabs.tsx");
    /** 상단 시안 v2 (Owner 2026-10-28): 한 줄 `판매·둘러보기·지역·카테고리 | 📍·필터` — 위치 이름·↺ 는 이 줄에 없음 */
    expect(tabs).toContain('<TradeHeaderLocationPinButton placement="icon-only" />');
    expect(tabs).not.toContain("data-marketplace-browse-reset");
    /** Owner 2026-10-28: 헤더 3단(조건 칩 줄) 없음 — 조건은 필터 시트 「적용된 조건」에서만 */
    expect(tabs).not.toContain("data-marketplace-condition-chips");
    expect(tabs).not.toContain("data-marketplace-topic-chip");
    expect(tabs).not.toContain("data-marketplace-search-chip");
    expect(tabs).toContain("countMarketAppliedConditions");
    const sheet = read("components/trade/MarketFilterSheet.tsx");
    expect(sheet).toContain("data-marketplace-applied-conditions");
    expect(sheet).toContain("removeMarketCondition(baseSearch, c.key)");
    /** 거래 E: 「판매」 탭만 판매 허브로 간다 */
    expect(tabs).toContain('const href = "/market/sell";');
    for (const key of ["sell", "browse", "nearby", "categories"]) {
      expect(tabs).toContain(`data-marketplace-tab="${key}"`);
    }
    expect(tabs).toContain("buildTradeSortTabHref(searchParams.toString(), sort)");
    expect(read("lib/trade/tabs/trade-sort-tab-href.ts")).toContain('next.set("sort", "near")');
  });

  it("preserves q when switching category href", () => {
    expect(
      buildTradeMarketFeedHref({
        categoryId: "used-car",
        baseSearch: "q=Toyota&lgu=pasig",
      })
    ).toBe("/market?q=Toyota&lgu=pasig&category=used-car");
  });

  it("전체 href drops q so default Marketplace feed is unscoped search", () => {
    expect(buildTradeMarketFeedHref({ baseSearch: "q=Toyota&lgu=pasig" })).toBe(
      "/market?lgu=pasig"
    );
  });
});
