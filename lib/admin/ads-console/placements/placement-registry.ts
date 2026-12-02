/**
 * 광고 자리 정의 — 앱 전체 자리 한 목록 (광고 설계 v4 §2 표 · Owner 「권장안대로 승인」 2026-12-01).
 *
 * 행 하나 = 자리 하나. 광고 종류가 아니라 자리 단위로 규격·개수·순서 규칙을 둔다.
 * 값은 기존 정의(SSOT)를 import 해서 쓰고 여기서 숫자를 새로 정하지 않는다:
 *  - 피드 배너 상한: `feed-ad-pool-capacity` (정보공유 전체 9 · 주제 6 · 마켓 3) · 넘김 간격/자리당 장수: `banner-placement-capacity-ssot` · `feed-ad-random-slots`
 *  - DIPICK 배너 규격·최대: `delivery-ad-stage2-surface-contract` · `delivery-ad-inventory` · `banner-placement-capacity-ssot`
 *  - 매장 홍보 홈 최대: `homePaidAdInsertionPolicyMax` (정책 없음 = 5)
 *  - 팝업 규격·한 번에: `platform-popup/types` · `creative-pixel-ssot` · `entry-policy`
 *  - 당겨서 새로고침 띠: `ptr-reveal-contract`
 *  - 인트로 최대 20 · 긴 변: `launch-intro/pool`
 *  - 홈 배너 최대 10 · 규격: `home-layout-contract` · 넘김: `HomeBanner`
 *  - 내정보 배너 순서: `MY_PAGE_BANNER_CUSTOMER_ORDER` (priority 작은 것 먼저)
 *  - 이벤트 배너 최대 3 · 넘김: `load-active-event-hero-banners`
 * 순수 모듈 (서버·화면·시험 공용). 문구는 키만(`lib/i18n/catalog/ads-v4-c.ts`).
 */
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdsConsoleKind } from "@/lib/admin/ads-console/types";
import { BANNER_PLACEMENT_CAPACITY_SSOT } from "@/lib/ads/banner-placement-capacity-ssot";
import { FEED_AD_LOUNGE_CAPACITY_DEFAULTS, feedAdPoolCapacity } from "@/lib/ads/feed-ad-pool-capacity";
import { FEED_AD_RANDOM_SLOT_SIZE } from "@/lib/ads/feed-ad-random-slots";
import { FEED_AD_RECOMMENDED_UPLOAD } from "@/lib/ads/feed-ad-geometry";
import { FEED_AD_COMMUNITY_CREATIVE_SPECS } from "@/lib/ads/feed-ad-community-card";
import {
  STAGE2_BROWSE_TOP_GEOMETRY,
  STAGE2_HOME_BEFORE_REST_GEOMETRY,
  STAGE2_HOME_HERO_GEOMETRY,
} from "@/lib/stores/advertising/delivery-ad-stage2-surface-contract";
import { DELIVERY_AD_INVENTORY_SEEDS } from "@/lib/stores/advertising/delivery-ad-inventory";
import { homePaidAdInsertionPolicyMax } from "@/lib/stores/composition/stores-composition-insertion-live";
import { PLATFORM_POPUP_CREATIVE_ASPECT, PLATFORM_POPUP_GLOBAL_SURFACES } from "@/lib/platform-popup/types";
import { DIBAY_CANONICAL_POPUP_CREATIVE_SIZE } from "@/lib/platform-popup/creative-pixel-ssot";
import { DEFAULT_PLATFORM_POPUP_ENTRY_POLICY } from "@/lib/platform-popup/entry-policy";
import { PTR_BAND_SPECS } from "@/lib/platform-popup/ptr-reveal-contract";
import { LAUNCH_INTRO_POOL_MAX_ACTIVE, LAUNCH_INTRO_POOL_MIN_LONG_EDGE } from "@/lib/launch-intro/pool";
import { HOME_BANNERS_MAX, HOME_BANNER_HERO_RATIO, HOME_BANNER_IMAGE_PX } from "@/lib/home/home-layout-contract";
import { MY_PAGE_BANNER_CUSTOMER_ORDER } from "@/lib/my/mypage-tables-select";
import {
  EVENT_HERO_BANNER_MAX,
  EVENT_HERO_BANNER_ROTATE_MS,
} from "@/lib/platform-promotion-distribution/load-active-event-hero-banners";

/** 홈 배너 자동 넘김 — `components/home-hub/HomeBanner.tsx` 의 HOME_BANNER_AUTO_MS 와 같은 값이어야 한다(시험이 대조) */
export const HOME_BANNER_ROTATE_MS_EXPECTED = 4000;

export type PlacementDomain = "community" | "trade" | "dipick" | "app";
export const PLACEMENT_DOMAINS: readonly PlacementDomain[] = ["community", "trade", "dipick", "app"];

export type PlacementSpotKey =
  | "community_feed_all"
  | "community_feed_topic"
  | "community_boost"
  | "trade_feed_home"
  | "trade_feed_category"
  | "trade_boost"
  | "dipick_home_hero"
  | "dipick_home_middle"
  | "dipick_category_top"
  | "dipick_search_top"
  | "dipick_sponsored"
  | "app_popup"
  | "app_ptr"
  | "app_intro"
  | "app_home_banner"
  | "app_my_banner"
  | "app_event_banner";

/** random = 고객 화면이 무작위 · admin = 어드민이 순서를 정함(위가 먼저) · policy = 규칙으로 정해짐(바꿀 수 없음) */
export type PlacementOrderMode = "random" | "admin" | "policy";

/** 규칙 순서의 이름 (policy 일 때) */
export type PlacementPolicyOrder = "recent_paid" | "end_soon" | "recent_edit" | "single";

/**
 * 어드민 순서를 저장하는 곳 — 「위가 먼저」를 표마다 다른 숫자 방향으로 바꿔 쓴다.
 *  - asc  = 작은 숫자가 먼저 (DIPICK sort_order · 인트로 sort_order · 내정보 배너 priority)
 *  - desc = 큰 숫자가 먼저 (팝업·당겨서 새로고침 priority)
 *  - array = 배열 순서 그대로 (홈 배너 · home_layout)
 */
export type PlacementOrderStore =
  | { table: "store_banner_ad_campaigns"; column: "sort_order"; direction: "asc" }
  | { table: "platform_popup_campaigns"; column: "priority"; direction: "desc" }
  | { table: "launch_intro_creatives"; column: "sort_order"; direction: "asc" }
  | { table: "my_page_banners"; column: "priority"; direction: "asc" | "desc" }
  | { table: "admin_settings.home_layout"; column: "banners"; direction: "array" };

export type PlacementOrderDirection = "asc" | "desc" | "array";

/** 자리를 더 나누는 기준 — 주제별·카테고리별·업종별·화면별 */
export type PlacementSplit = "none" | "topic" | "category" | "browse" | "surface" | "event_placement";

export type PlacementPoster = "member" | "store" | "operator";
export type PlacementMoney = "point" | "cash" | "free";

export type PlacementImageSpec =
  | { kind: "image"; ratio: readonly [number, number] | null; ratioLabel: string | null; minWidth: number | null; minHeight: number | null; minLongEdge?: number | null }
  | { kind: "post" }
  | { kind: "store_card" };

export type PlacementSpot = {
  key: PlacementSpotKey;
  domain: PlacementDomain;
  nameKey: MessageKey;
  image: PlacementImageSpec;
  /** 한 번에 보이는 수 · 넘김 간격(ms, 없으면 null) · 자리당 넘김 장수(피드 배너만) */
  perView: { visible: number; rotateMs: number | null; perSlot: number | null };
  /**
   * 최대 — value = 기본 최대(null = 제한 없음). per = 자리 전체 · 대상(주제·카테고리·업종·화면)마다.
   * editable = 어드민에서 바꿀 설정이 있다(지금은 정보공유 피드 상한만 — `/api/admin/feed-ads/lounge-slots`).
   */
  max: { value: number | null; per: "spot" | "target"; editable: boolean };
  orderMode: PlacementOrderMode;
  policyOrder: PlacementPolicyOrder | null;
  orderStore: PlacementOrderStore | null;
  split: PlacementSplit;
  /** 화면별로 나누는 자리(팝업·당겨서 새로고침)의 화면 목록 */
  surfaces: readonly string[] | null;
  posters: readonly PlacementPoster[];
  money: readonly PlacementMoney[];
  /** 이 자리에 들어가는 광고 종류 (광고 콘솔 종류) */
  kinds: readonly AdsConsoleKind[];
  /** 원장 위치 키 (원장 행 `location_key`) — 피드·인트로·홈 배너는 원장 대신 원천 표에서 센다 */
  ledgerLocationKeys: readonly string[];
  /** 판매 안 함으로 정해진 자리 (결정 10-3) */
  notSold?: boolean;
};

const ratioOf = (w: number, h: number) => [w, h] as const;
const sponsoredKeys = DELIVERY_AD_INVENTORY_SEEDS.filter((s) => s.productKind === "store_sponsored" && s.isActive).map(
  (s) => s.key
);
const searchTopSeed = DELIVERY_AD_INVENTORY_SEEDS.find((s) => s.key === "STORES_SEARCH_TOP")!;
const myBannerFirstOrder = MY_PAGE_BANNER_CUSTOMER_ORDER[0]!;
const homeHeroPx = HOME_BANNER_IMAGE_PX[HOME_BANNER_HERO_RATIO];
const [homeRatioW, homeRatioH] = HOME_BANNER_HERO_RATIO.split(":").map(Number) as [number, number];

/** 정보공유·마켓 피드 배너 공통 넘김 */
const feedPerView = (key: "COMMUNITY_HOME" | "TRADE_HOME") => ({
  visible: BANNER_PLACEMENT_CAPACITY_SSOT[key].visibleAtOnce,
  rotateMs: BANNER_PLACEMENT_CAPACITY_SSOT[key].rotationIntervalMs,
  perSlot: FEED_AD_RANDOM_SLOT_SIZE,
});

const communityMain = FEED_AD_COMMUNITY_CREATIVE_SPECS.mobile;
const tradeFeedImage: PlacementImageSpec = {
  kind: "image",
  ratio: ratioOf(FEED_AD_RECOMMENDED_UPLOAD.standardWidthPx / FEED_AD_RECOMMENDED_UPLOAD.standardHeightPx, 1),
  ratioLabel: FEED_AD_RECOMMENDED_UPLOAD.aspectLabel,
  minWidth: FEED_AD_RECOMMENDED_UPLOAD.minWidthPx,
  minHeight: FEED_AD_RECOMMENDED_UPLOAD.minHeightPx,
};

const dipickImage = (g: typeof STAGE2_HOME_HERO_GEOMETRY): PlacementImageSpec => ({
  kind: "image",
  ratio: ratioOf(g.aspectW, g.aspectH),
  ratioLabel: g.ratioLabel,
  minWidth: g.minimumWidth,
  minHeight: g.minimumHeight,
});

const dipickPerView = (key: "STORES_HOME_HERO" | "STORES_HOME_INLINE_1" | "STORES_CATEGORY_TOP" | "STORES_SEARCH_TOP") => ({
  visible: BANNER_PLACEMENT_CAPACITY_SSOT[key].visibleAtOnce,
  rotateMs: BANNER_PLACEMENT_CAPACITY_SSOT[key].rotationIntervalMs,
  perSlot: null,
});

const DIPICK_ORDER: PlacementOrderStore = { table: "store_banner_ad_campaigns", column: "sort_order", direction: "asc" };
const POPUP_ORDER: PlacementOrderStore = { table: "platform_popup_campaigns", column: "priority", direction: "desc" };

/** 앱 전체 자리 — v4 §2 표 순서 그대로 */
export const PLACEMENT_SPOTS: readonly PlacementSpot[] = [
  // ── 정보공유 ──
  {
    key: "community_feed_all",
    domain: "community",
    nameKey: "ads_v4_c_spot_community_feed_all",
    image: {
      kind: "image",
      ratio: ratioOf(communityMain.aspectW, communityMain.aspectH),
      ratioLabel: communityMain.aspectLabel,
      minWidth: communityMain.minWidth,
      minHeight: communityMain.minHeight,
    },
    perView: feedPerView("COMMUNITY_HOME"),
    max: { value: FEED_AD_LOUNGE_CAPACITY_DEFAULTS.COMMUNITY_HOME, per: "spot", editable: true },
    orderMode: "random",
    policyOrder: null,
    orderStore: null,
    split: "none",
    surfaces: null,
    posters: ["member", "operator"],
    money: ["point", "free"],
    kinds: ["feed_member", "feed_admin"],
    ledgerLocationKeys: ["COMMUNITY_HOME"],
  },
  {
    key: "community_feed_topic",
    domain: "community",
    nameKey: "ads_v4_c_spot_community_feed_topic",
    image: {
      kind: "image",
      ratio: ratioOf(communityMain.aspectW, communityMain.aspectH),
      ratioLabel: communityMain.aspectLabel,
      minWidth: communityMain.minWidth,
      minHeight: communityMain.minHeight,
    },
    perView: feedPerView("COMMUNITY_HOME"),
    max: { value: FEED_AD_LOUNGE_CAPACITY_DEFAULTS.COMMUNITY_TOPIC, per: "target", editable: true },
    orderMode: "random",
    policyOrder: null,
    orderStore: null,
    split: "topic",
    surfaces: null,
    posters: ["member", "operator"],
    money: ["point", "free"],
    kinds: ["feed_member", "feed_admin"],
    ledgerLocationKeys: ["COMMUNITY_TOPIC"],
  },
  {
    key: "community_boost",
    domain: "community",
    nameKey: "ads_v4_c_spot_community_boost",
    image: { kind: "post" },
    perView: { visible: 1, rotateMs: null, perSlot: null },
    max: { value: null, per: "spot", editable: false },
    orderMode: "policy",
    policyOrder: "recent_paid",
    orderStore: null,
    split: "none",
    surfaces: null,
    posters: ["member"],
    money: ["point"],
    kinds: ["community_promotion"],
    ledgerLocationKeys: ["COMMUNITY_BOOST_TOP"],
  },
  // ── 마켓 ──
  {
    key: "trade_feed_home",
    domain: "trade",
    nameKey: "ads_v4_c_spot_trade_feed_home",
    image: tradeFeedImage,
    perView: feedPerView("TRADE_HOME"),
    max: { value: feedAdPoolCapacity("TRADE_HOME"), per: "spot", editable: false },
    orderMode: "random",
    policyOrder: null,
    orderStore: null,
    split: "none",
    surfaces: null,
    posters: ["member", "operator"],
    money: ["point", "free"],
    kinds: ["feed_member", "feed_admin"],
    ledgerLocationKeys: ["TRADE_HOME"],
  },
  {
    key: "trade_feed_category",
    domain: "trade",
    nameKey: "ads_v4_c_spot_trade_feed_category",
    image: tradeFeedImage,
    perView: feedPerView("TRADE_HOME"),
    max: { value: feedAdPoolCapacity("TRADE_CATEGORY"), per: "target", editable: false },
    orderMode: "random",
    policyOrder: null,
    orderStore: null,
    split: "category",
    surfaces: null,
    posters: ["member", "operator"],
    money: ["point", "free"],
    kinds: ["feed_member", "feed_admin"],
    ledgerLocationKeys: ["TRADE_CATEGORY"],
  },
  {
    key: "trade_boost",
    domain: "trade",
    nameKey: "ads_v4_c_spot_trade_boost",
    image: { kind: "post" },
    perView: { visible: 1, rotateMs: null, perSlot: null },
    max: { value: null, per: "spot", editable: false },
    orderMode: "policy",
    policyOrder: "recent_paid",
    orderStore: null,
    split: "none",
    surfaces: null,
    posters: ["member"],
    money: ["point"],
    kinds: ["trade_promotion"],
    ledgerLocationKeys: ["TRADE_BOOST_TOP"],
  },
  // ── DIPICK ──
  {
    key: "dipick_home_hero",
    domain: "dipick",
    nameKey: "ads_v4_c_spot_dipick_home_hero",
    image: dipickImage(STAGE2_HOME_HERO_GEOMETRY),
    perView: dipickPerView("STORES_HOME_HERO"),
    max: { value: BANNER_PLACEMENT_CAPACITY_SSOT.STORES_HOME_HERO.max, per: "spot", editable: false },
    orderMode: "admin",
    policyOrder: null,
    orderStore: DIPICK_ORDER,
    split: "none",
    surfaces: null,
    posters: ["store", "operator"],
    money: ["cash", "free"],
    kinds: ["delivery_banner"],
    ledgerLocationKeys: ["STORES_HOME_HERO"],
  },
  {
    key: "dipick_home_middle",
    domain: "dipick",
    nameKey: "ads_v4_c_spot_dipick_home_middle",
    image: dipickImage(STAGE2_HOME_BEFORE_REST_GEOMETRY),
    perView: dipickPerView("STORES_HOME_INLINE_1"),
    max: { value: BANNER_PLACEMENT_CAPACITY_SSOT.STORES_HOME_INLINE_1.max, per: "spot", editable: false },
    orderMode: "admin",
    policyOrder: null,
    orderStore: DIPICK_ORDER,
    split: "none",
    surfaces: null,
    posters: ["operator"],
    money: ["free"],
    kinds: ["delivery_banner"],
    ledgerLocationKeys: ["STORES_HOME_INLINE_1"],
  },
  {
    key: "dipick_category_top",
    domain: "dipick",
    nameKey: "ads_v4_c_spot_dipick_category_top",
    image: dipickImage(STAGE2_BROWSE_TOP_GEOMETRY),
    perView: dipickPerView("STORES_CATEGORY_TOP"),
    max: { value: BANNER_PLACEMENT_CAPACITY_SSOT.STORES_CATEGORY_TOP.max, per: "target", editable: false },
    orderMode: "admin",
    policyOrder: null,
    orderStore: DIPICK_ORDER,
    split: "browse",
    surfaces: null,
    posters: ["operator"],
    money: ["free"],
    kinds: ["delivery_banner"],
    ledgerLocationKeys: ["STORES_CATEGORY_TOP"],
  },
  {
    key: "dipick_search_top",
    domain: "dipick",
    nameKey: "ads_v4_c_spot_dipick_search_top",
    image: {
      kind: "image",
      ratio: ratioOf(searchTopSeed.aspectRatioWidth, searchTopSeed.aspectRatioHeight),
      ratioLabel: `${searchTopSeed.aspectRatioWidth}:${searchTopSeed.aspectRatioHeight}`,
      minWidth: null,
      minHeight: null,
    },
    perView: dipickPerView("STORES_SEARCH_TOP"),
    max: { value: BANNER_PLACEMENT_CAPACITY_SSOT.STORES_SEARCH_TOP.max, per: "spot", editable: false },
    orderMode: "policy",
    policyOrder: "single",
    orderStore: null,
    split: "none",
    surfaces: null,
    posters: ["operator"],
    money: ["free"],
    kinds: ["delivery_banner"],
    ledgerLocationKeys: ["STORES_SEARCH_TOP"],
    notSold: true,
  },
  {
    key: "dipick_sponsored",
    domain: "dipick",
    nameKey: "ads_v4_c_spot_dipick_sponsored",
    image: { kind: "store_card" },
    perView: { visible: 1, rotateMs: null, perSlot: null },
    // 홈 = 정책 없음 기본 5 (업종은 업종 정책값 — 대상별로 따로)
    max: { value: homePaidAdInsertionPolicyMax([]), per: "spot", editable: false },
    orderMode: "policy",
    policyOrder: "end_soon",
    orderStore: null,
    split: "none",
    surfaces: null,
    posters: ["store"],
    money: ["cash"],
    kinds: ["delivery_sponsored"],
    ledgerLocationKeys: sponsoredKeys,
  },
  // ── 앱 공통 ──
  {
    key: "app_popup",
    domain: "app",
    nameKey: "ads_v4_c_spot_app_popup",
    image: {
      kind: "image",
      ratio: ratioOf(PLATFORM_POPUP_CREATIVE_ASPECT.w, PLATFORM_POPUP_CREATIVE_ASPECT.h),
      ratioLabel: `${PLATFORM_POPUP_CREATIVE_ASPECT.w}:${PLATFORM_POPUP_CREATIVE_ASPECT.h}`,
      minWidth: DIBAY_CANONICAL_POPUP_CREATIVE_SIZE.width,
      minHeight: DIBAY_CANONICAL_POPUP_CREATIVE_SIZE.height,
    },
    perView: { visible: DEFAULT_PLATFORM_POPUP_ENTRY_POLICY.maxPerEntry, rotateMs: null, perSlot: null },
    max: { value: null, per: "target", editable: false },
    orderMode: "admin",
    policyOrder: null,
    orderStore: POPUP_ORDER,
    split: "surface",
    surfaces: PLATFORM_POPUP_GLOBAL_SURFACES,
    posters: ["operator"],
    money: ["free"],
    kinds: ["popup_admin", "popup_owner"],
    ledgerLocationKeys: ["POPUP"],
  },
  {
    key: "app_ptr",
    domain: "app",
    nameKey: "ads_v4_c_spot_app_ptr",
    image: {
      kind: "image",
      ratio: ratioOf(PTR_BAND_SPECS.tablet.aspectW, PTR_BAND_SPECS.tablet.aspectH),
      ratioLabel: `${PTR_BAND_SPECS.tablet.aspectW}:${PTR_BAND_SPECS.tablet.aspectH}`,
      minWidth: PTR_BAND_SPECS.tablet.minSourceWidth,
      minHeight: PTR_BAND_SPECS.tablet.minSourceHeight,
    },
    perView: { visible: 1, rotateMs: null, perSlot: null },
    max: { value: null, per: "target", editable: false },
    orderMode: "admin",
    policyOrder: null,
    orderStore: POPUP_ORDER,
    split: "surface",
    surfaces: PLATFORM_POPUP_GLOBAL_SURFACES,
    posters: ["operator"],
    money: ["free"],
    kinds: ["ptr"],
    ledgerLocationKeys: ["PTR"],
  },
  {
    key: "app_intro",
    domain: "app",
    nameKey: "ads_v4_c_spot_app_intro",
    image: { kind: "image", ratio: null, ratioLabel: null, minWidth: null, minHeight: null, minLongEdge: LAUNCH_INTRO_POOL_MIN_LONG_EDGE },
    perView: { visible: 1, rotateMs: null, perSlot: null },
    max: { value: LAUNCH_INTRO_POOL_MAX_ACTIVE, per: "spot", editable: false },
    orderMode: "admin",
    policyOrder: null,
    orderStore: { table: "launch_intro_creatives", column: "sort_order", direction: "asc" },
    split: "none",
    surfaces: null,
    posters: ["operator"],
    money: ["free"],
    kinds: ["intro"],
    ledgerLocationKeys: [],
  },
  {
    key: "app_home_banner",
    domain: "app",
    nameKey: "ads_v4_c_spot_app_home_banner",
    image: {
      kind: "image",
      ratio: ratioOf(homeRatioW, homeRatioH),
      ratioLabel: HOME_BANNER_HERO_RATIO,
      minWidth: homeHeroPx.minW,
      minHeight: homeHeroPx.minH,
    },
    perView: { visible: 1, rotateMs: HOME_BANNER_ROTATE_MS_EXPECTED, perSlot: null },
    max: { value: HOME_BANNERS_MAX, per: "spot", editable: false },
    orderMode: "admin",
    policyOrder: null,
    orderStore: { table: "admin_settings.home_layout", column: "banners", direction: "array" },
    split: "none",
    surfaces: null,
    posters: ["operator"],
    money: ["free"],
    kinds: ["home_banner"],
    ledgerLocationKeys: [],
  },
  {
    key: "app_my_banner",
    domain: "app",
    nameKey: "ads_v4_c_spot_app_my_banner",
    image: { kind: "image", ratio: null, ratioLabel: null, minWidth: null, minHeight: null },
    perView: { visible: 1, rotateMs: null, perSlot: null },
    max: { value: null, per: "spot", editable: false },
    orderMode: "admin",
    policyOrder: null,
    orderStore: {
      table: "my_page_banners",
      column: "priority",
      direction: myBannerFirstOrder.ascending ? "asc" : "desc",
    },
    split: "none",
    surfaces: null,
    posters: ["operator"],
    money: ["free"],
    kinds: ["my_banner"],
    ledgerLocationKeys: ["MYPAGE_TOP"],
  },
  {
    key: "app_event_banner",
    domain: "app",
    nameKey: "ads_v4_c_spot_app_event_banner",
    image: dipickImage(STAGE2_HOME_HERO_GEOMETRY),
    perView: { visible: 1, rotateMs: EVENT_HERO_BANNER_ROTATE_MS, perSlot: null },
    max: { value: EVENT_HERO_BANNER_MAX, per: "target", editable: false },
    // 이벤트 배너는 순서 저장 칸이 없다(배포 표에 순서 열 없음) — 고객 화면 = 최근 수정이 먼저 (v4 §2 표)
    orderMode: "policy",
    policyOrder: "recent_edit",
    orderStore: null,
    split: "event_placement",
    surfaces: ["TRADE_HOME", "COMMUNITY_HOME"],
    posters: ["operator"],
    money: ["free"],
    kinds: ["event_hero"],
    ledgerLocationKeys: ["EVENT_HERO"],
  },
];

export const PLACEMENT_SPOT_KEYS: readonly PlacementSpotKey[] = PLACEMENT_SPOTS.map((s) => s.key);

export function isPlacementSpotKey(v: unknown): v is PlacementSpotKey {
  return typeof v === "string" && (PLACEMENT_SPOT_KEYS as readonly string[]).includes(v);
}

export function placementSpot(key: PlacementSpotKey): PlacementSpot {
  return PLACEMENT_SPOTS.find((s) => s.key === key)!;
}

export function placementSpotsOfDomain(domain: PlacementDomain): PlacementSpot[] {
  return PLACEMENT_SPOTS.filter((s) => s.domain === domain);
}

/** 이 광고 종류가 들어갈 수 있는 자리 (B 등록 1단계 「자리 고르기」 · 복사 때 자리 찾기) */
export function placementSpotsOfKind(kind: AdsConsoleKind): PlacementSpot[] {
  return PLACEMENT_SPOTS.filter((s) => s.kinds.includes(kind));
}

/** 원장 위치 키 → 자리 (DIPICK 배너는 위치 키로 자리가 갈린다) */
export function placementSpotOfLedgerLocation(locationKey: string | null | undefined): PlacementSpot | null {
  const k = String(locationKey ?? "").trim().toUpperCase();
  if (!k) return null;
  return PLACEMENT_SPOTS.find((s) => s.ledgerLocationKeys.includes(k)) ?? null;
}

export const PLACEMENT_DOMAIN_NAME_KEY: Readonly<Record<PlacementDomain, MessageKey>> = {
  community: "ads_v4_c_domain_community",
  trade: "ads_v4_c_domain_trade",
  dipick: "ads_v4_c_domain_dipick",
  app: "ads_v4_c_domain_app",
};

export const PLACEMENT_POSTER_NAME_KEY: Readonly<Record<PlacementPoster, MessageKey>> = {
  member: "ads_v4_c_poster_member",
  store: "ads_v4_c_poster_store",
  operator: "ads_v4_c_poster_operator",
};

export const PLACEMENT_MONEY_NAME_KEY: Readonly<Record<PlacementMoney, MessageKey>> = {
  point: "ads_v4_c_money_point",
  cash: "ads_v4_c_money_cash",
  free: "ads_v4_c_money_free",
};

/** 순서 방식 이름 키 */
export function placementOrderNameKey(spot: Pick<PlacementSpot, "orderMode" | "policyOrder">): MessageKey {
  if (spot.orderMode === "random") return "ads_v4_c_order_random";
  if (spot.orderMode === "admin") return "ads_v4_c_order_admin";
  switch (spot.policyOrder) {
    case "recent_paid":
      return "ads_v4_c_order_policy_recent_paid";
    case "end_soon":
      return "ads_v4_c_order_policy_end_soon";
    case "recent_edit":
      return "ads_v4_c_order_policy_recent_edit";
    default:
      return "ads_v4_c_order_policy_single";
  }
}

/**
 * 자리·순서 화면 주소 (자리 지도 카드·확인 필요 링크).
 * `basePath` = 범위판 주소(예: `/admin/community/ads/placements`) — 없으면 공통 화면 주소.
 */
export function placementsHref(spot: PlacementSpotKey, target?: string | null, basePath = "/admin/advertising/placements"): string {
  const q = new URLSearchParams({ spot });
  if (target) q.set("target", target);
  return `${basePath}?${q.toString()}`;
}

/** 빈 자리 줄 → 등록 (B 의 등록 화면이 `?spot=` 을 읽는다) · `basePath` = 범위판 등록 주소(없으면 공통) */
export function placementNewAdHref(spot: PlacementSpotKey, target?: string | null, basePath = "/admin/advertising/new"): string {
  const q = new URLSearchParams({ spot });
  if (target) q.set("target", target);
  return `${basePath}?${q.toString()}`;
}
