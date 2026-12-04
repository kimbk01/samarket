/**
 * 옛 광고 목록 주소 → 새 화면 (impl-spec §2 · 설계 §4 「옛 주소는 새 화면으로 넘겨 끊긴 링크 0」).
 * 거름 쿼리(도메인·상태·종류·광고주·검색)는 새 화면 값으로 바꿔 유지한다. 순수 함수 (page.tsx · 시험 공용).
 * 광고 설계 v4 7-19 (Owner 「권장안대로 승인」 2026-12-01): 종류별 옛 편집 화면(`/admin/feed-ads/[id]/edit` 등)도
 * 광고 상세(`/admin/advertising/ads/<kind>/<id>`)로 넘긴다 — 수정은 상세 화면 수정 모드(`?edit=1`) 하나.
 * 종류·id 판정 = `ADS_CONSOLE_LEGACY_EDIT_ROUTES`(순수) + `legacy-edit-redirect-server.ts`(후보 종류 중 실제 있는 행).
 */
import { isAdsLedgerKind } from "@/lib/admin/ads-ledger/ad-ledger-presentation";
import { adsConsoleStatusOfLedgerTab, parseAdsConsoleDomainParam } from "@/lib/admin/ads-console/kinds";
import { isAdsConsoleKindGroup, isAdsConsoleStatus, type AdsConsoleKind } from "@/lib/admin/ads-console/types";
import { adsFormSpotFromLegacySlug } from "@/lib/admin/ads-console/new-kinds";
import type { MessageKey } from "@/lib/i18n/messages";

export type LegacySearchParams = Record<string, string | string[] | undefined>;

export const ADS_CONSOLE_LEGACY_ROUTES = [
  "/admin/advertising/boosts",
  "/admin/advertising/applications",
  "/admin/advertising/operations",
  "/admin/advertising/banners",
  "/admin/advertising/lounge-slots",
  "/admin/advertising/direct",
  "/admin/advertising/direct/trade",
  "/admin/advertising/direct/community",
  "/admin/advertising/direct/delivery",
  "/admin/advertising/direct/popup",
  "/admin/feed-ads",
  "/admin/feed-ad-products",
  "/admin/trade/promotions",
  "/admin/community/promotions",
  "/admin/platform-popup",
  "/admin/ptr-reveal-ads",
  "/admin/my/banners",
  "/admin/delivery-ads/manage",
  "/admin/ad-applications",
  // 이벤트 배너 메뉴(플랫폼 운영 › 배너)는 없애고 전체 광고 · 이벤트 배너(상단)로 — 편집은 광고 상세 「자세히 편집」(이벤트 화면)
  "/admin/platform-promotion/banners",
  // DIPICK 운영 배너 만들기(옛 주소) → 광고 등록 · DIPICK 배너 (같은 만들기 화면 · `?copyFrom=` 유지)
  "/admin/delivery-ads/first-party/new",
  // ── 광고 설계 v4 7-18 · 7-19 (2026-12-01): 같은 값을 두 곳에서 고치던 옛 화면 → 새 화면
  "/admin/trade-ad-policies",
  "/admin/delivery-ads/commercial-settings",
  "/admin/delivery-ads/inventory",
  "/admin/platform-promotion/intro",
  "/admin/delivery-ads/cash-charges",
  "/admin/point-charges",
  // `/admin/community/point-charges` 는 넘기지 않고 정보 공유 범위판(같은 충전 승인 부품, 회원 포인트 고정)으로 연다 (정보 공유 설계 v2 §5-2 · 2026-12-02)
  // `/admin/trade/point-charges` 도 넘기지 않고 마켓 범위판(같은 부품, service_domain = trade)으로 연다 (어드민 감사 6단계 G11 · 2026-12-03)
] as const;

export type AdsConsoleLegacyRoute = (typeof ADS_CONSOLE_LEGACY_ROUTES)[number];

function first(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v ?? "").trim();
}

function build(path: string, q: Record<string, string | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}

/** 옛 원장 `family` 거름 → 새 종류 이름 */
function groupOfLegacyFamily(family: string): string | null {
  const f = family.toLowerCase();
  if (f === "promote") return "promotion";
  if (f === "popup") return "popup";
  if (f === "sponsored") return "dipick_sponsored";
  return null;
}

/** 옛 원장 거름 쿼리 → 전체 광고 거름 (도메인 · 상태 · 종류 · 광고주 · 매장 · 검색) */
export function adsConsoleListQueryFromLegacy(sp: LegacySearchParams, base?: Record<string, string>): Record<string, string | null> {
  const status = first(sp.status);
  const kind = first(sp.kind);
  const group = first(sp.group) || groupOfLegacyFamily(first(sp.family)) || "";
  const domain = parseAdsConsoleDomainParam(first(sp.domain));
  return {
    advertiserClass: first(sp.advertiserClass) || null,
    domain: domain ?? null,
    kind: isAdsLedgerKind(kind) || kind === "home_banner" ? kind : null,
    group: isAdsConsoleKindGroup(group) ? group : null,
    status: status && status !== "all" ? (isAdsConsoleStatus(status) ? status : adsConsoleStatusOfLedgerTab(status)) : null,
    currency: first(sp.currency) || null,
    // 마켓 재감사 v2 U-4: 판매자·구매자 상세 「상위노출 전체 보기」(`?userId=`)의 회원 거름도 광고주로 옮긴다
    advertiser: first(sp.advertiser) || first(sp.store_id) || first(sp.storeId) || first(sp.userId) || null,
    q: first(sp.q) || first(sp.search) || null,
    ...(base ?? {}),
  };
}

/**
 * 옛 등록 종류 이름(`feed_trade` 등) → 자리 먼저 등록 폼 주소 (`/admin/advertising/new?spot=…`).
 * 옛 복사 id(`copyFrom={id}`)는 종류를 붙여 `copyFrom={kind}:{id}` 로 — `/admin/advertising/new/[kind]` 이동 page 와 같은 규칙.
 */
const LEGACY_NEW_COPY_KIND = {
  feed_community: "feed_admin",
  feed_trade: "feed_admin",
  delivery_banner: "delivery_banner",
  popup: "popup_admin",
} as const;

export function adsFormNewHref(legacyKind: keyof typeof LEGACY_NEW_COPY_KIND, copyFrom?: string | null): string {
  const c = (copyFrom ?? "").trim();
  return build("/admin/advertising/new", {
    spot: adsFormSpotFromLegacySlug(legacyKind),
    copyFrom: c ? (c.includes(":") ? c : `${LEGACY_NEW_COPY_KIND[legacyKind]}:${c}`) : null,
  });
}

/** 옛 주소 → 새 주소 */
export function adsConsoleLegacyRedirectHref(route: AdsConsoleLegacyRoute, sp: LegacySearchParams): string {
  const list = (base?: Record<string, string>) => build("/admin/advertising/ads", adsConsoleListQueryFromLegacy(sp, base));
  const domain = parseAdsConsoleDomainParam(first(sp.domain));
  switch (route) {
    case "/admin/advertising/boosts":
      return list({ group: "promotion" });
    case "/admin/advertising/applications":
      return build("/admin/advertising/approvals", adsConsoleListQueryFromLegacy(sp));
    case "/admin/advertising/operations":
    case "/admin/advertising/banners":
      return list();
    case "/admin/advertising/lounge-slots":
      return "/admin/advertising/placements";
    case "/admin/advertising/direct":
      return build("/admin/advertising/new", { domain: domain ?? null });
    // 옛 등록 주소는 자리 먼저 등록 폼으로 바로 (중간 `/admin/advertising/new/<종류>` 이동을 거치지 않는다 · 재감사 v2 §1-8)
    case "/admin/advertising/direct/trade":
      return adsFormNewHref("feed_trade");
    case "/admin/advertising/direct/community":
      return adsFormNewHref("feed_community");
    case "/admin/advertising/direct/delivery":
      return adsFormNewHref("delivery_banner");
    case "/admin/advertising/direct/popup":
      return adsFormNewHref("popup");
    case "/admin/feed-ads":
      return list({ group: "feed_banner" });
    case "/admin/feed-ad-products":
      return "/admin/advertising/products";
    case "/admin/trade/promotions":
      return list({ group: "promotion", domain: "trade" });
    case "/admin/community/promotions":
      return list({ group: "promotion", domain: "community" });
    case "/admin/platform-popup":
      return list({ group: "popup" });
    case "/admin/ptr-reveal-ads":
      return list({ group: "ptr" });
    case "/admin/my/banners":
      return list({ group: "my_banner" });
    case "/admin/platform-promotion/banners":
      return list({ kind: "event_hero" });
    case "/admin/delivery-ads/manage":
      return list({ domain: "delivery" });
    case "/admin/delivery-ads/first-party/new":
      return adsFormNewHref("delivery_banner", first(sp.copyFrom));
    case "/admin/trade-ad-policies":
      return "/admin/advertising/products?tab=point";
    case "/admin/delivery-ads/commercial-settings":
      return "/admin/advertising/products?tab=cash";
    case "/admin/delivery-ads/inventory":
      return build("/admin/advertising/placements", { domain: "delivery" });
    case "/admin/platform-promotion/intro":
      // 인트로 전체 설정(켜기·OS 복귀)은 자리·순서 › 앱 인트로에 있다 (v4 재감사 4 · 2026-12-01)
      return "/admin/advertising/placements?spot=app_intro";
    case "/admin/delivery-ads/cash-charges":
      return build("/admin/advertising/charges", {
        charge: "cash",
        requestId: first(sp.requestId) || null,
        store_id: first(sp.store_id) || first(sp.storeId) || null,
        status: cashChargeStatusOfLegacy(first(sp.status)),
      });
    case "/admin/point-charges":
      return build("/admin/advertising/charges", {
        charge: "point",
        // 옛 문의 참조는 `chargeId` 로 보냈다 — 같은 신청을 열도록 이어받는다 (정보 공유 단독 운영 1단계 · 2026-12-01)
        requestId: first(sp.requestId) || first(sp.chargeId) || null,
        status: pointChargeStatusOfLegacy(first(sp.status)),
      });
    case "/admin/ad-applications": {
      const d = first(sp.domain).toLowerCase();
      if (d === "trade" || d === "community") return build("/admin/advertising/ads", { group: "promotion", domain: d });
      if (d === "feed") return "/admin/advertising/approvals?group=feed_banner";
      if (d === "delivery") return "/admin/advertising/approvals?domain=delivery";
      return "/admin/advertising/approvals";
    }
    default:
      return "/admin/advertising/ads";
  }
}

/**
 * 광고 현황(`/admin/advertising`)에 옛 원장 거름 쿼리가 붙어 오면 → 전체 광고(같은 거름).
 * 현황 화면 자체 쿼리(advertiserClass·domain 만)는 그대로 현황.
 */
export function adsConsoleOverviewLegacyRedirect(sp: LegacySearchParams): string | null {
  const legacyKeys = ["status", "kind", "family", "advertiser", "store_id", "storeId", "location", "q", "mode", "tab"];
  if (!legacyKeys.some((k) => first(sp[k]))) return null;
  return build("/admin/advertising/ads", adsConsoleListQueryFromLegacy(sp));
}

/** 옛 충전 화면 상태 거름 → 충전 승인 거름 (`open`·`approved`·`rejected`·`all` — 모르는 값·대기 = 기본 「처리 대기」) */
function pointChargeStatusOfLegacy(raw: string): string | null {
  const v = raw.toLowerCase();
  return v === "all" || v === "approved" || v === "rejected" ? v : null;
}
function cashChargeStatusOfLegacy(raw: string): string | null {
  const v = raw.toLowerCase();
  return v === "all" || v === "approved" || v === "rejected" ? v : null;
}

/**
 * 종류별 옛 편집 화면 → 광고 상세 후보 종류 (광고 설계 v4 7-19).
 * 한 주소가 여러 종류일 수 있으면(DIPICK 배너/매장 홍보 · 운영/매장 팝업) 후보를 순서대로 두고, 서버가 실제 있는 행으로 고른다.
 * 피드 배너 캠페인은 종류와 상세 id 가 함께 바뀔 수 있어(회원 신청 행 = 신청 id) `feed_campaign` 으로 따로 푼다.
 * 넘기지 않는 실제 화면 page 는 넣지 않는다 — 운영 팝업 상세(`/admin/platform-popup/[campaignId]`)는 형태 선택·그림 전체형 편집 화면
 * 그대로라(설계 v3 · 2026-12-01) 2026-12-04 이 표에서 뺐다(재감사 v2 §7). 표의 주소는 모두 이 도우미로 넘기는 page 여야 한다(시험).
 */
export const ADS_CONSOLE_LEGACY_EDIT_ROUTES = {
  "/admin/feed-ads/[campaignId]/edit": "feed_campaign",
  "/admin/feed-ad-requests/[id]": ["feed_member"],
  "/admin/delivery-ads/[campaignId]": ["delivery_banner", "delivery_sponsored"],
  "/admin/platform-popup/requests/[requestId]": ["popup_owner"],
  "/admin/ptr-reveal-ads/[campaignId]": ["ptr"],
  "/admin/my/banners/[id]/edit": ["my_banner"],
} as const satisfies Record<string, "feed_campaign" | readonly AdsConsoleKind[]>;

export type AdsConsoleLegacyEditRoute = keyof typeof ADS_CONSOLE_LEGACY_EDIT_ROUTES;

const LEGACY_ID_RE = /^[0-9A-Za-z_-]{1,80}$/;

/** 옛 편집 화면 id 가 상세 주소로 쓸 수 있는 값인지 (상세 라우트와 같은 규칙) */
export function isAdsConsoleLegacyEditId(id: string | null | undefined): id is string {
  return typeof id === "string" && LEGACY_ID_RE.test(id);
}

/** 상세 주소 (수정 모드로 열지는 화면이 정한다 — 옛 편집 화면에서 왔으면 `edit=1`) */
export function adsConsoleLegacyEditTargetHref(kind: AdsConsoleKind, id: string): string {
  return `/admin/advertising/ads/${encodeURIComponent(kind)}/${encodeURIComponent(id)}?edit=1`;
}

/** 행을 찾지 못했을 때 — 그 종류의 전체 광고 목록 (끊긴 화면 대신) */
export function adsConsoleLegacyEditFallbackHref(route: AdsConsoleLegacyEditRoute): string {
  const c = ADS_CONSOLE_LEGACY_EDIT_ROUTES[route];
  if (c === "feed_campaign") return "/admin/advertising/ads?group=feed_banner";
  return build("/admin/advertising/ads", { kind: c[0] });
}

/**
 * 넘기지 않고 남긴 옛 화면 — 광고 아닌 설정이 함께 있는 화면. 맨 위에 안내 한 줄 + 새 화면 링크 (`AdsConsoleEditorNotice`).
 * - Partner 가입: 가입 매장 관리 (월정액 가격은 상품·가격)
 * - 앱 홈 구성: 칸 순서·서비스 입구 등 광고 아닌 설정 (홈 배너 등록·수정·순서는 광고·배너)
 * - 이벤트: 이벤트 관리 (이벤트 배너 노출·순서는 광고·배너)
 */
export const ADS_CONSOLE_EDITOR_SCREENS = {
  partner: {
    path: "/admin/delivery-ads/partner",
    body: "ads_console_editor_notice_partner",
    link: "ads_console_editor_notice_link_products",
    href: "/admin/advertising/products?tab=cash",
  },
  home_layout: {
    path: "/admin/menus/home-layout",
    body: "ads_v4_f_notice_home_layout",
    link: "ads_v4_f_notice_link_home_banners",
    href: "/admin/advertising/placements?spot=app_home_banner",
  },
  platform_events: {
    path: "/admin/platform-events",
    body: "ads_v4_f_notice_platform_events",
    link: "ads_v4_f_notice_link_event_banners",
    href: "/admin/advertising/placements?spot=app_event_banner",
  },
} as const satisfies Record<string, { path: string; body: MessageKey; link: MessageKey; href: string }>;

export type AdsConsoleEditorScreen = keyof typeof ADS_CONSOLE_EDITOR_SCREENS;
