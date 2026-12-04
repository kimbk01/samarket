/**

 * `/stores` 홈 허브 — 주소 헤더·taxonomy FOUC·피드 스켈레톤 분리 계약.

 */

const fs = require("fs");

const path = require("path");



const root = path.join(__dirname, "..");



function read(rel) {

  return fs.readFileSync(path.join(root, rel), "utf8");

}



function fail(message) {

  console.error(`verify-stores-home-hub-contract: ${message}`);

  process.exitCode = 1;

}



function assertIncludes(source, needle, context) {

  if (!source.includes(needle)) fail(`${context}: missing "${needle}"`);

}



function assertNotIncludes(source, needle, context) {

  if (source.includes(needle)) fail(`${context}: forbidden "${needle}"`);

}



function assertFileMissing(rel, context) {

  if (fs.existsSync(path.join(root, rel))) fail(`${context}: legacy file must be removed (${rel})`);

}



const headerChrome = read("components/stores/home/hub/StoresHomeHeaderChrome.tsx");

assertIncludes(

  headerChrome,

  "resolveDeliveryHomeHeaderButtonLabel",

  "stores header must use shared header label resolver"

);

assertIncludes(

  headerChrome,

  "DibayPtrSlot",

  "stores header must mount shared PTR hint slot"

);

assertIncludes(

  read("components/ptr/DibayPtrSlot.tsx"),

  "ptr_pull_hint",

  "shared PTR slot must show pull-to-refresh hint copy"

);

assertNotIncludes(

  headerChrome,

  't("store_address_manage_link")',

  "stores header button must not use address-manage link copy"

);



const searchModal = read("components/stores/home/hub/StoresHomeSearchModal.tsx");

const philifeInbox = read("components/philife/PhilifeHeaderNotificationInbox.tsx");

const tier1OverlayBackdrop = read("lib/ui/tier1-header-overlay-backdrop.ts");

assertIncludes(

  tier1OverlayBackdrop,

  "sam-tier1-header-overlay-backdrop",

  "tier1 header overlay backdrop must define single CSS class"

);

assertIncludes(

  searchModal,

  "TIER1_HEADER_OVERLAY_BACKDROP_CLASS",

  "stores search popup must use unified tier1 overlay backdrop"

);

assertIncludes(

  philifeInbox,

  "TIER1_HEADER_OVERLAY_BACKDROP_CLASS",

  "tier1 notification inbox must use unified tier1 overlay backdrop"

);

assertNotIncludes(

  searchModal,

  "stores-home-search-popup__backdrop",

  "stores search must not use legacy per-feature backdrop class"

);



const headerLabel = read("lib/addresses/delivery-home-header-label.ts");

assertNotIncludes(

  headerLabel,

  't("store_address_manage_link")',

  "header label resolver must not call address-manage i18n key"

);



const quickCategories = read("components/stores/home/hub/StoresHomeQuickCategories.tsx");

const categorySticky = read("components/stores/home/hub/StoresHomeCategoryStickyBelow.tsx");

const hub = read("components/stores/home/hub/StoresHomeHub.tsx");

assertNotIncludes(

  quickCategories,

  'from "@/lib/stores/browse-mock',

  "home categories must not import browse mock dataset"

);

assertNotIncludes(

  quickCategories,

  "browse-industry-merge",

  "home categories must not use localStorage browse industry overrides"

);

assertNotIncludes(

  quickCategories,

  "listBrowsePrimaryIndustries(",

  "home categories must not call browse mock primary list"

);

assertNotIncludes(

  quickCategories,

  "listBrowseSubIndustries(",

  "home categories must not call browse mock sub list"

);

assertNotIncludes(

  quickCategories,

  "subRevealProgress",

  "home categories must not use sticky sub reveal progress"

);

assertNotIncludes(

  categorySticky,

  "StoresHomeSubCategoryReveal",

  "sticky below must not render 2nd category reveal"

);

assertIncludes(

  categorySticky,

  "StoresHomePrimaryCategoriesSkeleton",

  "home category sticky must show layout skeleton before taxonomy ready"

);

assertIncludes(

  categorySticky,

  "StoresHomePrimaryCategoryPanel",

  "primary category panel must live in header stack"

);

assertIncludes(

  read("components/stores/home/hub/StoresHomeCategoryHeaderStack.tsx"),

  "StoresHomePrimaryCategoryPanel",

  "header stack must mount primary category before sub category"

);

assertIncludes(

  categorySticky,

  "STORES_HOME_PRIMARY_CATEGORY_SECTION_SCROLL_BODY",

  "primary category must use header row wrapper"

);

assertIncludes(

  read("lib/stores/use-stores-home-pull-refresh.ts"),

  "DO NOT: 스크롤 본문",

  "pull refresh must document header-only expansion contract"

);

assertNotIncludes(

  read("lib/stores/use-stores-home-pull-refresh.ts"),

  "translate3d",

  "pull refresh must not translate scroll body"

);

assertNotIncludes(

  read("lib/stores/use-stores-home-pull-refresh.ts"),

  "window.addEventListener(\"touchmove\"",

  "pull refresh must bind touchmove to scroll root not window (iOS)"

);

assertIncludes(

  read("lib/stores/use-stores-home-pull-refresh.ts"),

  "data-main-hub-scroll-body",

  "pull refresh must document scroll root target for iOS"

);

assertIncludes(

  read("lib/ui/ptr/use-dibay-ptr-gesture.ts"),

  "computeDibayPtrPullPxFromTouchDy",

  "pull refresh must use shared rubber-band pull curve"

);

assertIncludes(

  read("lib/stores/stores-home-pull-refresh-store.ts"),

  "computeStoresHomePullPxFromTouchDy = computeDibayPtrPullPxFromTouchDy",

  "stores home PTR must keep rubber-band alias on shared curve"

);

assertIncludes(

  read("lib/ui/ptr/dibay-ptr-ssot.ts"),

  "DIBAY_PTR_THRESHOLD_PX = 58",

  "pull refresh threshold must stay at +20% over legacy 48px"

);

assertIncludes(

  read("lib/stores/stores-home-pull-refresh-store.ts"),

  "STORES_HOME_PULL_REFRESH_THRESHOLD_PX = DIBAY_PTR_THRESHOLD_PX",

  "stores home PTR threshold must alias shared SSOT (58px)"

);

assertIncludes(

  read("components/stores/home/hub/StoresHomeHub.tsx"),

  "force: true",

  "pull refresh must force network home-feed reload"

);

assertIncludes(

  read("lib/stores/stores-home-pull-refresh-store.ts"),

  "addStoresHomePullRefreshHandler",

  "pull refresh must support multiple domain handlers"

);

assertIncludes(

  read("components/ptr/DibayPtrSlot.tsx"),

  "DibayPtrSpinner",

  "pull refresh must show buffering spinner while refreshing"

);

assertIncludes(

  read("lib/stores/stores-home-pull-refresh-store.ts"),

  "resolveStoresHomePullRefreshSlotPx",

  "pull refresh must settle release height before spinner"

);

assertIncludes(

  quickCategories,

  "addStoresHomePullRefreshHandler",

  "pull refresh must reload taxonomy on release"

);

/** PTR gesture — Trade parity host in AppStickyHeader (not QuickCategories). */
const storesHomePtrHost = read("components/stores/home/hub/StoresHomePullRefreshHost.tsx");
assertIncludes(
  storesHomePtrHost,
  "useStoresHomePullRefresh",
  "stores home PTR host must enable pull-to-refresh gesture"
);
assertIncludes(
  read("components/layout/AppStickyHeader.tsx"),
  "StoresHomePullRefreshHost",
  "AppStickyHeader must mount stores home PTR host on /stores"
);
assertIncludes(
  read("lib/stores/use-stores-home-pull-refresh.ts"),
  "bindStickyHeader: true",
  "pull refresh must bind sticky header as well as scroll body (delivery chrome)"
);

const deliveryLayoutShell = read("components/delivery/navigation/StoresDeliveryLayoutShell.tsx");

assertIncludes(

  deliveryLayoutShell,

  "useStoresHomeTouchRelease",

  "delivery list layout must release stuck iOS touch focus after tap"

);

assertNotIncludes(

  categorySticky,

  "HorizontalDragScroll",

  "primary category must not use drag scroll that captures pointer after tab select"

);

assertNotIncludes(

  quickCategories,

  "STORES_HOME_PRIMARY_CATEGORY_STICKY_BELOW",

  "home categories must not register legacy stickyBelow primary rail"

);

assertNotIncludes(

  read("components/stores/home/hub/StoresHomeCategoryStickyBelow.tsx"),

  "StoresHomePrimaryCategoryHeaderSticky",

  "home must not use scroll-hide primary header stickyBelow"

);

assertNotIncludes(

  read("components/stores/home/hub/StoresHomeCategoryStickyBelow.tsx"),

  "subCategoryInView",

  "header primary must stay visible regardless of scroll"

);

assertIncludes(
  read("lib/stores/stores-home-category-chrome-store.ts"),
  "resolveHomeSubsForPrimarySlug",
  "home primary select must resolve subs from taxonomy in chrome store"
);

assertIncludes(
  read("lib/stores/stores-home-category-chrome-store.ts"),
  "subs,",
  "selectHomePrimary must patch subs atomically with activeSlug"
);

assertIncludes(
  read("components/stores/home/hub/StoresHomeSubCategoryPanel.tsx"),
  "onBrowseSubTaxonomyCommit",
  "HOME 2차 must begin browse sub pending like browse chips"
);

assertIncludes(
  read("lib/stores/stores-browse-snapshot.ts"),
  "applyBrowseSubFilterContractToPrefetchedFilter",
  "NEW browse path must apply Filter CONTRACT after live ranking"
);

assertIncludes(

  read("lib/stores/stores-home-category-chrome-store.ts"),

  "deriveHomeSecondaryReveal",

  "home secondary reveal must be single canonical selector in chrome store"

);

assertIncludes(

  read("components/stores/home/hub/StoresHomeSubCategoryPanel.tsx"),

  "deriveHomeSecondaryReveal",

  "sub category panel must gate on canonical secondary reveal"

);

assertNotIncludes(

  read("lib/stores/stores-home-category-chrome-store.ts"),

  "subCategoryInView",

  "dead subCategoryInView must be removed from chrome store"

);

const categoryHeaderStack = read("components/stores/home/hub/StoresHomeCategoryHeaderStack.tsx");

/** v6 (2026-10-30 Owner 승인) — 홈 헤더엔 주소·검색창만, 상단 탭·아이콘 판은 본문(`DeliveryHomeMenuBoard`)과 함께 스크롤 */
assertNotIncludes(

  read("components/layout/AppStickyHeader.tsx"),

  "<StoresHomeCategoryHeaderStack",

  "sticky header must not mount the legacy gold category stack on /stores (v6)"

);

assertIncludes(

  hub,

  "<DeliveryHomeMenuBoard",

  "hub must mount the menu board (top tabs · icons · shortcuts) in the scroll body"

);

assertNotIncludes(

  hub,

  "StoresHomeCategorySeedPanelClient",

  "hub must not mount category panels in scroll body"

);

assertIncludes(

  categoryHeaderStack,

  "StoresHomeSubCategoryPanel",

  "header stack must mount 2nd category panel"

);

assertIncludes(

  categoryHeaderStack,

  "StoresHomePrimaryCategoryPanel",

  "header stack must mount 1st category panel before 2nd"

);

const categoryBridgeBody = categoryHeaderStack.slice(categoryHeaderStack.indexOf("return ("));

assertIncludes(

  categoryBridgeBody,

  "<StoresHomePrimaryCategoryPanel />",

  "category header stack must mount 1st category first"

);

assertIncludes(

  categoryBridgeBody,

  "<StoresHomeSubCategoryPanel />",

  "category header stack must mount 2nd category after 1st"

);

assertNotIncludes(

  quickCategories,

  "subCategoryInView",

  "home categories must not branch primary tap on scroll visibility"

);

assertNotIncludes(

  quickCategories,

  "useState<string | null>(null)",

  "home categories must not duplicate pickedSlug in React local state"

);

assertIncludes(

  quickCategories,

  "selectHomePrimary",

  "home primary selection must use chrome store canonical writer"

);

assertIncludes(

  read("components/stores/home/hub/StoresHomeSubCategoryPanel.tsx"),

  "stores-home-sub-slide-in",

  "sub category panel must slide in on primary change"

);

assertIncludes(

  read("lib/stores/stores-home-ui.ts"),

  "STORES_HOME_SUB_CATEGORY_RAIL",

  "sub category must use single-row horizontal swipe rail"

);

assertIncludes(

  read("components/stores/home/hub/StoresHomeSubCategoryPanel.tsx"),

  "STORES_HOME_SUB_CATEGORY_RAIL",

  "sub category panel must use horizontal swipe rail constant"

);

assertNotIncludes(

  read("lib/stores/stores-home-category-chrome-store.ts"),

  "subCategoryInView",

  "chrome store must not retain dead subCategoryInView field"

);

assertIncludes(

  read("lib/stores/stores-home-sub-category-slide.ts"),

  "360",

  "sub category slide must use 360ms timing"

);

assertIncludes(

  read("app/delivery-tokens.css"),

  "--delivery-home-category-icon-compact",

  "delivery tokens must define compact primary category icon"

);

assertIncludes(

  read("lib/stores/stores-home-category-chrome-store.ts"),

  "snapshotsEqual",

  "category chrome store must dedupe patch notify"

);

const categoryChrome = read("lib/stores/stores-home-category-chrome-store.ts");

assertIncludes(

  categoryChrome,

  "STORES_HOME_CATEGORY_CHROME_EMPTY_SNAPSHOT",

  "category chrome server snapshot must start empty (no seed paint)"

);

assertNotIncludes(

  categoryChrome,

  "getStoresHomeTaxonomySeedState",

  "category chrome must not import taxonomy seed"

);

assertIncludes(

  quickCategories,

  "readStoresHomeTaxonomyFromClientCache",

  "home categories must hydrate taxonomy from TTL cache"

);

assertNotIncludes(

  quickCategories,

  "getStoresHomeTaxonomySeedState",

  "home categories must not paint static taxonomy seed"

);

assertIncludes(

  quickCategories,

  "resolveStoresHomeTaxonomyFromApi",

  "home categories must load taxonomy from admin API"

);

assertIncludes(

  read("lib/stores/stores-home-taxonomy-client.ts"),

  "STORES_HOME_TAXONOMY_EMPTY",

  "home taxonomy client must default to empty not seed"

);



assertIncludes(hub, "<StoresHomeQuickCategories />", "hub must always mount categories");

function readStoresHubPage() {
  const candidates = ["app/(stores)/stores/page.tsx", "app/(main)/stores/page.tsx"];
  for (const rel of candidates) {
    const abs = path.join(root, rel);
    if (fs.existsSync(abs)) return fs.readFileSync(abs, "utf8");
  }
  fail("stores hub page missing — expected app/(stores)/stores/page.tsx");
  return "";
}
const storesPage = readStoresHubPage();
assertIncludes(
  storesPage,
  'data-stores-layout-profile="stores-hub"',
  "stores hub page must use stores-hub layout marker"
);

assertNotIncludes(
  storesPage,
  "export default async function StoresPage",
  "stores page must be sync"
);

assertIncludes(
  storesPage,
  "<StoresHub />",
  "stores page must render single client hub"
);

assertNotIncludes(
  storesPage,
  "StoresHomeInitialShellServer",
  "stores page must not SSR legacy initial shell (old 1·2차 category rails)"
);

assertNotIncludes(
  storesPage,
  "StoresHomeInitialShellClient",
  "stores page must not use dual SSR/client shell bridge"
);

assertNotIncludes(
  storesPage,
  "StoresHomeCategorySeedPanelServer",
  "stores page must not SSR category seed panel"
);

assertIncludes(
  hub,
  "StoresHomeQuickCategories",
  "hub must mount interactive category state bridge"
);

assertNotIncludes(
  categoryHeaderStack,
  "getElementById",
  "category header stack must not remove SSR seed DOM (no SSR seed)"
);

assertNotIncludes(
  hub,
  "categorySlot",
  "hub must not accept SSR category slot after initial shell extraction"
);

const hubLoadingBlock = hub.slice(
  hub.indexOf("showBlockingFeedSkeleton"),
  hub.indexOf("showBlockingFeedSkeleton") + 400
);

assertNotIncludes(

  hubLoadingBlock,

  "StoresHomeQuickCategories",

  "feed loading skeleton must not replace categories"

);



assertNotIncludes(
  read("components/stores/home/hub/StoresHomeFoodCard.tsx"),
  "animate-pulse",
  "home food cards must not use pulse skeleton after feed paint (list skeleton ban)"
);

assertNotIncludes(
  read("components/stores/home/hub/StoresHomeCategoriesSkeleton.tsx"),
  "animate-pulse",
  "home category pending chrome must be static size-stable surface (no pulse)"
);

assertNotIncludes(
  read("components/stores/browse/StoreBrowseFeaturedMenuSkeleton.tsx"),
  "animate-pulse",
  "browse featured menu pending must not pulse (list skeleton ban)"
);

assertIncludes(
  read("lib/stores/stores-home-route-prewarm.ts"),
  "resolveStoresHomePrewarmFeedSuffixes",
  "home route prewarm must use suffix resolver (no forced empty+region union)"
);

assertNotIncludes(
  read("lib/stores/stores-home-route-prewarm.ts"),
  'new Set(["", ...(opts.storeHomeFeedSuffixes',
  "home route prewarm must not force empty suffix alongside region keys"
);

/**
 * 계약 개정 2026-12-04 (설계 `app-resume-hub-flicker-design-2026-12-04` 2-1·2-6 · Owner 「승인, 구현」):
 * 첫 대기(목록 0개) = 하단 탭 뼈대와 같은 부품의 정지 매장 카드 자리(크기 고정). 예전 빈칸은 「뼈대 → 빈 화면 → 화면」 깜박임.
 * 깜빡이는 막대는 계속 금지.
 */
assertIncludes(
  read("components/stores/home/hub/StoresHomeHub.tsx"),
  "<StoresHomeFeedCardsPlaceholder",
  "cold cache-miss feed must use the shared static size-stable placeholder (same part as bottom-nav skeleton)"
);
/**
 * 계약 개정 2026-12-05 (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` C6·D1~D5 · Owner 「승인, 구현」):
 * DIPICK 첫 화면 자리는 `StoresHubFirstFold` 하나 — 하단 탭 뼈대·loading(같은 뼈대)·주소 문지기 확인 중이 같은 부품을 부른다.
 * 모집 중 자리는 실제 화면과 같은 배너 레이아웃·흐린 판 부품을 쓴다.
 */
assertIncludes(
  read("components/layout/BottomNavHubSkeleton.tsx"),
  "<StoresHubFirstFold",
  "DIPICK bottom-nav skeleton must use the single first-fold part (StoresHubFirstFold)"
);
assertIncludes(
  read("components/stores/home/hub/StoresHubFirstFold.tsx"),
  "<StoresHomeFirstFoldPlaceholder",
  "DIPICK first-fold part must reuse the same placeholder parts as the page"
);
assertIncludes(
  read("components/stores/home/hub/StoresHubFirstFold.tsx"),
  "<StoresHomeRecruitingFirstFold",
  "DIPICK first-fold part must draw the recruiting first screen shape (D2)"
);
assertIncludes(
  read("components/stores/home/hub/StoresHubFirstFold.tsx"),
  "<DeliveryViewerGuestLoginScreen",
  "DIPICK first-fold part must draw the guest login card shape (D4)"
);
assertIncludes(
  read("components/addresses/DeliveryRoutableAddressGate.tsx"),
  "<StoresHubFirstFold />",
  "address gate checking state on /stores must draw the DIPICK first-fold part, not an empty box (D1)"
);
for (const f of [
  "components/stores/home/hub/StoresHomeHub.tsx",
  "components/stores/home/hub/StoresHomeRecruitingFirstFold.tsx",
]) {
  assertIncludes(read(f), "<StoresHomeRecruitingDim", `${f} must use the shared recruiting dim part (D2)`);
}
assertIncludes(
  read("components/stores/home/hub/StoresHomeRecruitingFirstFold.tsx"),
  "<DeliveryRecruitingHeroLayout",
  "recruiting first-fold must use the same hero layout as the real screen (D2)"
);
assertIncludes(
  read("app/(main)/stores/loading.tsx"),
  "<MainSegmentPendingLoading",
  "/stores loading must render the bottom-nav skeleton (same first-fold part)"
);
assertNotIncludes(
  read("components/layout/hub-skeleton-parts.tsx"),
  "animate-pulse",
  "hub placeholder parts must be static pictures (no pulse)"
);



assertFileMissing(
  "components/stores/home/hub/StoresHomeAddressSheet.tsx",
  "stores home address entry must use /mypage/addresses, not the legacy sheet"
);



const deliveryAddr = read("lib/addresses/delivery-home-header-address.ts");

assertIncludes(

  deliveryAddr,

  "resolveDeliveryHomeHeaderDisplayLine",

  "delivery header must export display line resolver"

);

assertIncludes(deliveryAddr, "DO NOT", "delivery header module must document Google-only guard");

const feedDisplayContract = read("lib/stores/stores-home-feed-display-contract.ts");
assertIncludes(
  feedDisplayContract,
  "pickStoresHomePrimaryRowList",
  "feed display contract must define primary row list picker"
);
assertIncludes(
  feedDisplayContract,
  "detectStoresHomeEmptyRowListRegression",
  "feed display contract must expose empty-row regression detector"
);
assertIncludes(
  feedDisplayContract,
  'DO NOT: `open` exclude',
  "feed display contract must document open exclude + primary row pairing"
);

assertIncludes(
  hub,
  "StoresHomeCompositionSlotSection",
  "hub must render composition slots via policy-ordered sections"
);
const slotSection = read("components/stores/home/hub/StoresHomeCompositionSlotSection.tsx");
assertIncludes(
  slotSection,
  "StoresHomePrimaryStoreRowListSection",
  "slot1 must reuse primary store row list section renderer"
);
const hubFeedBlock = hub.slice(
  hub.indexOf("<StoresHomeHeroBanner"),
  hub.indexOf("<StoresHomeDeferredViewport")
);
assertIncludes(
  hubFeedBlock,
  "eagerSlots.map",
  "eager composition sections must render before deferred viewport"
);
assertNotIncludes(
  hubFeedBlock,
  "StoresHomeDeferredViewport",
  "primary row block slice must not include deferred viewport"
);

const belowFold = read("components/stores/home/hub/StoresHomeHubBelowFold.tsx");
assertIncludes(
  belowFold,
  "STORES_HOME_BELOW_FOLD_FEED_EXCLUDE_KEYS",
  "below-fold must use shared exclude keys constant"
);
assertIncludes(
  belowFold,
  "primaryRowStoreCount",
  "below-fold feed list must pass primary row count for emptyFallback guard"
);

const loadPolicy = read("lib/stores/stores-home-feed-load-policy.ts");
assertIncludes(
  loadPolicy,
  "applyStoresHomeFeedNetworkResult",
  "home feed load policy must preserve stores on network failure"
);
assertIncludes(
  loadPolicy,
  "DO NOT: catch",
  "load policy must document no clear-on-error"
);

const rowCard = read("components/stores/home/StoreDeliveryRowCard.tsx");
assertNotIncludes(
  rowCard,
  "kind: \"profile\"",
  "store row card must not use profile image as menu tile fallback"
);
assertIncludes(
  read("app/api/stores/home-feed/route.ts"),
  "thumbnail_url",
  "home-feed must include menu thumbnail in existing product query"
);

const foodCard = read("components/stores/home/hub/StoresHomeFoodCard.tsx");

assertNotIncludes(
  read("components/stores/home/hub/StoresHomeSubCategoryPanel.tsx"),
  "STORES_HOME_RESTAURANT_SUB_ICONS",
  "sub category panel must not use legacy food fallback PNGs"
);

assertNotIncludes(
  read("components/stores/home/hub/StoresHomeCategoryStickyBelow.tsx"),
  "STORES_HOME_PRIMARY_CATEGORY_ICONS",
  "primary category panel must not use legacy category fallback PNGs"
);
assertIncludes(
  foodCard,
  "entry.imageUrl",
  "food rail must prefer home-feed thumbnail before hydration batch"
);
assertNotIncludes(
  foodCard,
  "useStoresHomeOverlayDeferUntilInput",
  "food rail must not defer thumbnails until user input"
);

const feedSections = read("lib/stores/stores-home-feed-sections.ts");
assertIncludes(
  feedSections,
  "imageUrl: item.imageUrl",
  "food entries must carry home-feed menu thumbnail"
);

assertIncludes(
  read("app/delivery-components.css"),
  "data-delivery-fs-16",
  "delivery focus inputs must use CSS 16px contract (Tailwind text-[16px] may purge)"
);

assertIncludes(
  read("components/stores/home/hub/StoresHomeSearchModal.tsx"),
  "data-delivery-fs-16",
  "stores search input must opt into 16px delivery font contract"
);

assertIncludes(
  read("lib/stores/stores-home-ui.ts"),
  "STORES_HOME_PRIMARY_CATEGORY_SECTION_INNER",
  "primary category rail must use centered inner column"
);

assertIncludes(
  foodCard,
  "deliveryStoreMenusPrewarm",
  "food rail must force-prewarm store menus on pointer intent (residual P0)"
);

assertIncludes(
  hub,
  "storesRef.current.length === 0",
  "hub cold first paint must bypass startTransition when list empty"
);

assertIncludes(
  hub,
  "feedReady",
  "hub must gate home-feed until boot-stable query suffix (Phase 4)"
);

assertIncludes(
  read("components/layout/hub-skeleton-parts.tsx"),
  "min-h-[min(48vh,420px)]",
  "hub pending placeholder must reserve first-fold height (Phase 4 CLS)"
);

assertIncludes(
  read("lib/stores/stores-home-feed-query-gate.ts"),
  "storeHomeFeedRegionOnlySuffix",
  "home-feed client key must be region-only (Phase 4 key split)"
);

function assertFileAbsent(rel, context) {
  if (fs.existsSync(path.join(root, rel))) fail(`${context}: file still exists "${rel}"`);
}

[
  "components/stores/home/hub/StoresHomeInitialShell.server.tsx",
  "components/stores/home/hub/StoresHomeInitialShell.client.tsx",
  "components/stores/home/hub/StoresHomeCategorySeedPanel.server.tsx",
  "components/stores/home/hub/stores-home-primary-category-rail-view.tsx",
  "components/stores/home/hub/stores-home-sub-category-rail-view.tsx",
  "components/stores/home/hub/stores-home-hero-banner-view.tsx",
  "components/stores/home/hub/stores-home-feed-skeleton-view.tsx",
  "lib/stores/stores-home-category-seed-panel-model.ts",
  // Phase 1 — orphan / legacy duplicate home surfaces (live SSOT = StoresHomeHub)
  "components/stores/home/StoreNearbyFeedSection.tsx",
  "components/stores/home/hub/StoresHomeSkeleton.tsx",
  "components/stores/home/StorePromoHeroBanner.tsx",
  "components/stores/home/StoreHubMyZoneSection.tsx",
  "components/stores/home/StoreHorizontalRail.tsx",
  "components/stores/home/StoreCategoryExploreSection.tsx",
  "components/stores/home/StoreCategoryTabBar.tsx",
  "components/stores/home/StorePrimaryIndustrySwitcher.tsx",
  "components/stores/home/hub/StoresHomeBuyerMyZone.tsx",
].forEach((rel) => assertFileAbsent(rel, "legacy stores home shell"));

assertNotIncludes(hub, "typeof window", "hub feed state must not use typeof window (hydration)");

assertIncludes(
  read("lib/stores/stores-home-taxonomy-display-contract.ts"),
  "GET `/api/stores/taxonomy`",
  "taxonomy display contract must document admin API authority"
);

assertIncludes(
  quickCategories,
  "fetchStoresTaxonomyDeduped",
  "home categories must fetch admin taxonomy API"
);

const storesHub = read("components/stores/StoresHub.tsx");
assertIncludes(
  storesHub,
  "prewarmStoresHomeRoute",
  "stores hub must prewarm taxonomy+feed on direct /stores entry"
);
assertIncludes(
  storesHub,
  "useLayoutEffect",
  "stores hub route prewarm must run in layout effect before paint"
);
assertIncludes(
  storesHub,
  "resolveStoresHomeFeedQueryGate",
  "stores hub must resolve boot-stable feed suffix before prewarm/load (Phase 4)"
);
assertIncludes(
  storesHub,
  "feedReady={feedReady}",
  "stores hub must pass feedReady into StoresHomeHub (Phase 4)"
);
assertIncludes(
  read("lib/stores/stores-home-route-prewarm.ts"),
  "prewarmStoreHomeFeedClientCache",
  "route prewarm must include home-feed client cache"
);

const taxonomyFetchIdx = quickCategories.indexOf("await fetchStoresTaxonomyDeduped");
const beforeTaxonomyFetch = quickCategories.slice(Math.max(0, taxonomyFetchIdx - 220), taxonomyFetchIdx);
assertIncludes(
  beforeTaxonomyFetch,
  "useLayoutEffect",
  "taxonomy network must start in layout effect (not delayed useEffect)"
);

assertIncludes(
  loadPolicy,
  "readStoresHomeFeedLiveStore",
  "load policy must read session live store before TTL cache"
);

const browsePrimaryTabs = read("components/stores/browse/StoresBrowseHeaderPrimaryTabs.tsx");
assertIncludes(
  browsePrimaryTabs,
  "dibaySecondaryTabClass",
  "browse primary tabs must use DIBAY secondary visual SSOT"
);
assertIncludes(
  browsePrimaryTabs,
  "DIBAY_SECONDARY_TABS_CLASS",
  "browse primary tabs scroll rail must use DIBAY secondary tabs class"
);
assertIncludes(
  read("app/dibay-chrome-ssot.css"),
  ".dibay-secondary-tab--active",
  "browse primary tab active must be styled in dibay-chrome-ssot"
);
assertIncludes(
  read("app/dibay-chrome-ssot.css").slice(
    read("app/dibay-chrome-ssot.css").indexOf(".dibay-secondary-tab--active")
  ),
  "font-weight: 600",
  "browse primary tab active must use SSOT active weight"
);
assertNotIncludes(
  browsePrimaryTabs,
  'classList.add("stores-browse-header-primary-tab--active")',
  "browse primary tabs must not imperatively add active class on click"
);
assertNotIncludes(
  browsePrimaryTabs,
  "storeCategoryPillClass",
  "browse primary tabs must not use filled chip active helper"
);
assertIncludes(
  browsePrimaryTabs,
  "onMenuOpenChange",
  "browse primary tabs must keep trailing ▼ menu control"
);
assertNotIncludes(
  browsePrimaryTabs,
  "delivery-category-chip",
  "browse primary tabs must not keep legacy delivery-category-chip class"
);

const browsePrimaryView = read("components/stores/browse/StoresBrowsePrimaryView.tsx");
assertNotIncludes(
  browsePrimaryView,
  "if (!primary || subs.length === 0)",
  "browse list must not block render on empty subs"
);
assertNotIncludes(
  browsePrimaryView,
  "browse-subtopic-scroll-chrome",
  "browse list must not import deleted subtopic scroll chrome module"
);
assertNotIncludes(
  browsePrimaryView,
  "resetBrowseSubtopicScrollChrome",
  "browse list must not reset subtopic scroll chrome from primary view"
);
assertNotIncludes(
  browsePrimaryView,
  "refreshBrowseSubtopicScrollChromeBindings",
  "browse list must not refresh subtopic scroll bindings from primary view"
);

const storesHomeUi = read("lib/stores/stores-home-ui.ts");
assertIncludes(
  storesHomeUi,
  "STORES_DELIVERY_CONTENT_INNER_CLASS",
  "stores delivery must expose content inner width SSOT"
);
assertIncludes(
  browsePrimaryView,
  "STORES_DELIVERY_CONTENT_INNER_CLASS",
  "browse list must use delivery content inner width SSOT"
);
assertNotIncludes(
  browsePrimaryView,
  "APP_MAIN_COLUMN_CLASS",
  "browse list must not use app main column width"
);
assertNotIncludes(
  browsePrimaryView,
  "PHILIFE_FEED_INSET_X_CLASS",
  "browse list must not use philife feed inset gutter"
);

const storesHomeHeaderChrome = read("lib/design/stores-home-header-chrome.ts");
assertIncludes(
  storesHomeHeaderChrome,
  "px-[var(--delivery-page-x)]",
  "stores home header chrome must use delivery page gutter on browse tabs inner"
);

const browseSubtopicCollapseChrome = read("lib/stores/browse-subtopic-collapse-chrome.ts");
assertIncludes(
  browseSubtopicCollapseChrome,
  "IntersectionObserver",
  "browse subtopic collapse must use IntersectionObserver"
);
assertIncludes(
  browseSubtopicCollapseChrome,
  "getStoreDetailAppScrollRootCached",
  "browse subtopic collapse must use main hub scroll root as IO root"
);
assertIncludes(
  browseSubtopicCollapseChrome,
  "subscribeAppShellScroll",
  "browse subtopic collapse must sync geometry on app shell scroll"
);
assertIncludes(
  browseSubtopicCollapseChrome,
  "resolveBrowseSubtopicCollapsedFromScroll",
  "browse subtopic collapse must use scroll-root hysteresis resolver"
);
assertIncludes(
  browseSubtopicCollapseChrome,
  "resolveBrowseSubtopicSentinelRelativeTop",
  "browse subtopic collapse must use header-resize-invariant sentinel offset"
);
assertIncludes(
  browseSubtopicCollapseChrome,
  "registerBrowseSubtopicCollapseSentinel",
  "browse subtopic collapse must register list sentinel element"
);
assertIncludes(
  browseSubtopicCollapseChrome,
  "resetBrowseSubtopicCollapseChrome",
  "browse subtopic collapse must reset on route change"
);
assertIncludes(
  browseSubtopicCollapseChrome,
  "resetBrowseSubtopicCollapseChromeForSessionExit",
  "browse subtopic collapse must reset expanded baseline on session exit"
);

const surfaceLifecycle = read("lib/stores/stores-category-surface-lifecycle.ts");
const deliveryShell = read("components/delivery/presentation/DeliveryPresentationShell.tsx");

assertIncludes(
  surfaceLifecycle,
  "applyStoresCategorySurfaceTransition",
  "category surface lifecycle must expose transition authority"
);
assertIncludes(
  surfaceLifecycle,
  "resetHomeCategorySession",
  "category surface lifecycle must reset home session on HOME→BROWSE"
);
assertIncludes(
  surfaceLifecycle,
  "clearBrowseCategorySession",
  "category surface lifecycle must clear browse session on BROWSE exit"
);
assertIncludes(
  surfaceLifecycle,
  "isNonStoresSurfacePath",
  "category surface lifecycle must classify NON-STORES paths"
);
assertIncludes(
  surfaceLifecycle,
  "wasHome && isNonStores",
  "category surface lifecycle must reset HOME on HOME→NON-STORES"
);
assertIncludes(
  surfaceLifecycle,
  "wasBrowse && isHome",
  "category surface lifecycle must reset HOME on BROWSE→HOME"
);
assertIncludes(
  deliveryShell,
  "applyStoresCategorySurfaceTransition",
  "delivery shell must wire category surface lifecycle"
);
assertIncludes(
  read("components/layout/MainAppProviders.tsx"),
  "StoresCategoryLifecycleBridge",
  "main app providers must mount category lifecycle bridge for NON-STORES"
);
assertIncludes(
  read("components/stores/StoresCategoryLifecycleBridge.tsx"),
  "applyStoresCategorySurfaceTransition",
  "category lifecycle bridge must call surface transition authority"
);
assertIncludes(
  deliveryShell,
  "syncBrowsePrimaryNavSettled",
  "delivery shell must settle browse primary pending nav"
);
assertIncludes(
  deliveryShell,
  "syncBrowseSubNavSettled",
  "delivery shell must settle browse sub pending nav"
);

assertNotIncludes(
  browsePrimaryView,
  "setBrowseSubChipOptimisticSub",
  "browse primary view must not clear optimistic sub locally"
);

assertNotIncludes(
  browsePrimaryTabs,
  "setBrowsePrimaryTabOptimisticSlug",
  "browse primary tabs must not clear optimistic primary locally"
);

assertIncludes(
  browsePrimaryTabs,
  "subscribeBrowsePrimaryTabPendingNav",
  "browse primary tabs must use pending nav store"
);

assertNotIncludes(
  browseSubtopicCollapseChrome,
  "resolveBottomNavScrollChromeAction",
  "browse subtopic collapse must not use scroll delta chrome action"
);
assertNotIncludes(
  browseSubtopicCollapseChrome,
  "isMainAppScrollBodyOverflowing",
  "browse subtopic collapse must not gate on overflow"
);
assertNotIncludes(
  browseSubtopicCollapseChrome,
  "useState",
  "browse subtopic collapse must not use React useState in module"
);

assertIncludes(
  browsePrimaryView,
  "BrowseSubtopicCollapseSentinel",
  "browse list must mount subtopic collapse sentinel"
);

const browseSubtopicSentinel = read("components/stores/browse/BrowseSubtopicCollapseSentinel.tsx");
assertIncludes(
  browseSubtopicSentinel,
  "data-browse-subtopic-collapse-sentinel",
  "browse sentinel must use data attribute marker"
);
assertNotIncludes(
  browseSubtopicSentinel,
  "resetBrowseSubtopicCollapseChrome",
  "browse sentinel must not force-expand before geometry sync on route change"
);
assertIncludes(
  browsePrimaryView,
  "subtopicCollapseRouteKey",
  "browse list must key sentinel reset off primary+sub"
);

const browseScrollChrome = read("lib/stores/browse-scroll-chrome.ts");
assertIncludes(
  browseScrollChrome,
  "isMainAppScrollBodyOverflowing",
  "browse scroll chrome must gate hide on overflow"
);
assertIncludes(
  browseScrollChrome,
  'action === "hold"',
  "browse scroll chrome must respect hold action"
);
assertIncludes(
  browseScrollChrome,
  "getMainAppScrollTop",
  "browse scroll chrome must read Y from main hub scroll root only"
);
assertNotIncludes(
  browseScrollChrome,
  "readScrollTopFromScrollTarget",
  "browse scroll chrome must not read scrollTop from event.target"
);

const browseRowCard = read("components/stores/home/StoreDeliveryRowCard.tsx");
assertIncludes(
  browseRowCard,
  "touch-pan-x",
  "browse row featured menu rail must isolate horizontal touch axis"
);
assertIncludes(
  browseRowCard,
  'touchAction: "pan-x"',
  "browse row featured menu rail must set touchAction pan-x"
);

const browseHeaderChrome = read("components/stores/browse/StoresBrowseHeaderChrome.tsx");
assertIncludes(
  browseHeaderChrome,
  "StoresBrowseHeaderScrollCollapse",
  "browse header must use scroll collapse wrapper"
);
/** v6 — 스크롤 시 주소줄(2단 32px)만 접힘, 메뉴 탭(3단)은 접힘 밖 */
assertIncludes(
  browseHeaderChrome,
  "MIRROR_ADDRESS_ROW_CLASS",
  "browse header must collapse the address row on scroll (v6)"
);
assertIncludes(
  browseHeaderChrome,
  "StoresBrowseHeaderMenuTabs",
  "browse header must keep 2단 menu tabs outside collapse wrapper (WP3)"
);
assertNotIncludes(
  browseHeaderChrome,
  "StoresBrowseHeaderPrimaryTabs",
  "browse header must not render legacy primary pill tabs (WP3 — 제목 ⌄ 패널로 대체)"
);

const browseScrollCollapse = read("components/stores/browse/StoresBrowseHeaderScrollCollapse.tsx");
assertIncludes(
  browseScrollCollapse,
  "useBrowseSubtopicCollapsed",
  "browse subtopic collapse UI must wire module store hook"
);

const browseSubtopicCollapsedHook = read("lib/stores/use-browse-subtopic-collapsed.ts");
assertIncludes(
  browseSubtopicCollapsedHook,
  "useSyncExternalStore",
  "browse subtopic collapsed hook must use useSyncExternalStore"
);

const deliveryComponents = read("app/delivery-components.css");
assertIncludes(
  deliveryComponents,
  "data-stores-browse-subtopic-collapse",
  "delivery CSS must define browse subtopic collapse"
);
assertIncludes(
  deliveryComponents,
  '[data-stores-browse-subtopic-collapse][data-collapsed="true"]',
  "browse subtopic collapse must define collapsed wrapper state"
);
assertIncludes(
  deliveryComponents,
  "height: var(--dibay-secondary-tab-row-h, 44px)",
  "browse primary collapse must use secondary tab row height"
);
assertIncludes(
  deliveryComponents,
  "height: 0",
  "browse subtopic collapse must shrink wrapper height to zero when collapsed"
);
assertNotIncludes(
  deliveryComponents,
  "translateY(-100%)",
  "browse subtopic collapse must not use transform-only hide"
);
assertNotIncludes(
  deliveryComponents,
  '[data-stores-browse-subtopic-collapse][data-collapsed="true"] {\n    max-height: 0',
  "browse subtopic collapse must not use max-height zero collapse"
);
assertNotIncludes(
  deliveryComponents,
  "transition: height 200ms ease",
  "browse subtopic collapse must not animate height (flicker)"
);

assertNotIncludes(
  deliveryComponents,
  "transition: height 200ms ease",
  "browse subtopic collapse must not animate height (flicker)"
);

// CUT3 — composer authority (HOME organic feed)
assertIncludes(
  hub,
  "composeLiveHomeFeed",
  "hub must invoke live composition once"
);
assertIncludes(
  hub,
  "resolveOrderedVisibleHomeCompositionSlots",
  "hub section order must follow resolved composition policy"
);
assertIncludes(
  slotSection,
  'case "slot0Food"',
  "slot0 food section renderer must exist"
);
assertIncludes(
  slotSection,
  'case "slot1Stores"',
  "slot1 primary row section renderer must exist"
);
assertNotIncludes(
  hub,
  "pickStoresHomeOpenNow",
  "hub must not use legacy openNow picker"
);
assertNotIncludes(
  hub,
  "pickStoresHomePrimaryRowList",
  "hub must not use legacy primary row picker"
);
assertNotIncludes(
  hub,
  "splitStoresHomeFeed",
  "hub must not split feed locally"
);
assertNotIncludes(
  belowFold,
  "splitStoresHomeFeed",
  "below-fold must not split feed"
);
assertNotIncludes(
  belowFold,
  "StoresHomeStoreDiscoveryRail",
  "below-fold must not mount vertical discovery rail"
);
assertIncludes(
  belowFold,
  "StoresHomeFoodDiscoveryRail",
  "below-fold must use food discovery rail"
);
assertIncludes(
  belowFold,
  "composition.slot2Food",
  "below-fold must consume composer slot2"
);
if (!fs.existsSync(path.join(root, "lib/stores/stores-home-composer.ts"))) {
  fail("CUT3 composer module must exist");
}
assertNotIncludes(
  foodCard,
  "인기",
  "food card must not show fake popular menu label"
);
assertNotIncludes(
  foodCard,
  "🔥",
  "food card must not show fake popular emoji label"
);

if (process.exitCode !== 1) {

  console.log("verify-stores-home-hub-contract: ok");

}


