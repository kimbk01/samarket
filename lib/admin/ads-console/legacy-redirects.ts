/**
 * 옛 광고 목록 주소 → 새 화면 (impl-spec §2 · 설계 §4 「옛 주소는 새 화면으로 넘겨 끊긴 링크 0」).
 * 거름 쿼리(도메인·상태·종류·광고주·검색)는 새 화면 값으로 바꿔 유지한다. 순수 함수 (page.tsx · 시험 공용).
 * 종류별 편집 상세(`/admin/feed-ads/[id]/edit` 등)는 넘기지 않는다 — 광고 상세 「자세히 편집」에서 연다.
 */
import { isAdsLedgerKind } from "@/lib/admin/ads-ledger/ad-ledger-presentation";
import { adsConsoleStatusOfLedgerTab, parseAdsConsoleDomainParam } from "@/lib/admin/ads-console/kinds";
import { isAdsConsoleKindGroup, isAdsConsoleStatus } from "@/lib/admin/ads-console/types";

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
    advertiser: first(sp.advertiser) || first(sp.store_id) || first(sp.storeId) || null,
    q: first(sp.q) || first(sp.search) || null,
    ...(base ?? {}),
  };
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
    case "/admin/advertising/direct/trade":
      return "/admin/advertising/new/feed_trade";
    case "/admin/advertising/direct/community":
      return "/admin/advertising/new/feed_community";
    case "/admin/advertising/direct/delivery":
      return "/admin/advertising/new/delivery_banner";
    case "/admin/advertising/direct/popup":
      return "/admin/advertising/new/popup";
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
