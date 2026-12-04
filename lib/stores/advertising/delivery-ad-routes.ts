/**
 * CUT B — Canonical route ownership (UI in CUT C / F).
 *
 * Ads dual-stack removal:
 * - `control` = cross-domain Ads Control Plane (관제) — read composition
 * - `hub` = Delivery store_sponsored + banner ops only — lifecycle list
 * Mutation detail remains `/admin/delivery-ads/[campaignId]` (single writer UI).
 */

export const DELIVERY_AD_OWNER_ROUTES = {
  hub: "/stores/owner/ads",
  createStoreSponsored: "/stores/owner/ads/new/store-sponsored",
  /** Banner Owner create — CUT E. */
  createBanner: "/stores/owner/ads/new/banner",
  /** R4 Partner membership apply / status. */
  partner: "/stores/owner/ads/partner",
  detail: (campaignId: string) =>
    `/stores/owner/ads/${encodeURIComponent(campaignId)}`,
} as const;

/**
 * 어드민 배달 광고 주소 — 광고·배너 화면의 정식 주소 (어드민 재감사 v2 §7 · 2026-12-04).
 * 옛 `/admin/delivery-ads/*` 목록 주소는 북마크만 살리는 이동 page 다 — 화면·알림 링크는 아래 정식 주소만 쓴다
 * (`lib/admin/__tests__/admin-href-targets-contract.test.ts` 가 옛 주소 링크를 막는다).
 */
export const DELIVERY_AD_ADMIN_ROUTES = {
  /** 광고 현황 (옛 `/admin/delivery-ads`) */
  control: "/admin/advertising",
  /** 전체 광고 · 배달 (옛 `/admin/delivery-ads/manage`) */
  hub: "/admin/advertising/ads?domain=delivery",
  /** 상품·가격 · 캐시 (옛 `/admin/delivery-ads/commercial-settings`) */
  commercialSettings: "/admin/advertising/products?tab=cash",
  /** 자리·순서 · 배달 (옛 `/admin/delivery-ads/inventory`) */
  inventory: "/admin/advertising/placements?domain=delivery",
  /** 충전 승인 · 캐시 (옛 `/admin/delivery-ads/cash-charges`) */
  cashCharges: "/admin/advertising/charges?charge=cash",
  /** 광고 등록 · DIPICK 배너 자리 (옛 `/admin/delivery-ads/first-party/new`) */
  firstPartyNew: "/admin/advertising/new?spot=dipick_home_hero",
  partnerMemberships: "/admin/delivery-ads/partner",
  /**
   * 광고 상세(수정 모드) — 상품 종류를 아는 곳은 바로 상세로 (매장 홍보 = delivery_sponsored · 배너 = delivery_banner).
   * 옛 상세 작업 화면(`/admin/delivery-ads/[id]`)이 넘기던 곳과 같다(`?edit=1`). 옛 `?product=`·`?focus=` 는 새 화면이 읽지 않는다.
   */
  detail: (campaignId: string, productKind: "banner" | "store_sponsored") =>
    `/admin/advertising/ads/${productKind === "store_sponsored" ? "delivery_sponsored" : "delivery_banner"}/${encodeURIComponent(campaignId)}?edit=1`,
  /**
   * 상품 종류를 모르는 곳(고객지원 참조 id · 재무 거래의 캠페인 id)만 — 서버가 원장에서 종류를 찾아 상세로 보낸다
   * (`ADS_CONSOLE_LEGACY_EDIT_ROUTES` 의 후보 2개 주소 · 종류 판정 page).
   */
  detailByLookup: (campaignId: string) => `/admin/delivery-ads/${encodeURIComponent(campaignId)}`,
  creative: (campaignId: string) =>
    `/admin/delivery-ads/${encodeURIComponent(campaignId)}/creative`,
} as const;

/** 상품 종류 문자열(원장·목록 값) → 상세 주소 종류 인자 (모르는 값 = 배너) */
export function deliveryAdProductOf(productKind: string | null | undefined): "banner" | "store_sponsored" {
  return String(productKind ?? "").trim().toLowerCase() === "store_sponsored" ? "store_sponsored" : "banner";
}

/** Existing writers redirected / mutation-disabled as of CUT F (옛 매장 홍보·배너 주소는 이동 표·이동 page 만 안다). */
export const DELIVERY_AD_LEGACY_ADMIN_ROUTES = {
  disposition: "canonical_redirect",
  canonical: "/admin/advertising/ads?domain=delivery",
} as const;
