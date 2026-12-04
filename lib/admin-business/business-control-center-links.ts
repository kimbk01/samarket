/**
 * Business Control Center → existing Admin surfaces.
 * Only emit deep-links when URL+API filter on stores.id is proven.
 * BUSINESS ROOT ID = stores.id
 */

export function businessCcOrdersByStoreHref(storeId: string): string {
  return `/admin/stores/orders/by-store/${encodeURIComponent(storeId.trim())}`;
}

export function businessCcStoreOrdersHref(storeId: string): string {
  return `/admin/store-orders?store_id=${encodeURIComponent(storeId.trim())}`;
}

export function businessCcProductsHref(storeId: string): string {
  return `/admin/store-products?store_id=${encodeURIComponent(storeId.trim())}`;
}

export function businessCcReviewsHref(storeId: string): string {
  return `/admin/store-reviews?store_id=${encodeURIComponent(storeId.trim())}`;
}

export function businessCcAuditHref(storeId: string): string {
  return `/admin/audit-logs?target_type=store&target_id=${encodeURIComponent(storeId.trim())}`;
}

/** Settlements list — UI seeds filter from store_id (API already filters). */
export function businessCcSettlementsHref(storeId: string): string {
  return `/admin/store-settlements?store_id=${encodeURIComponent(storeId.trim())}`;
}

export function businessCcCancellationsHref(storeId: string): string {
  return `/admin/stores/orders/cancellations?store_id=${encodeURIComponent(storeId.trim())}`;
}

export function businessCcRefundsHref(storeId: string): string {
  return `/admin/stores/orders/refunds?store_id=${encodeURIComponent(storeId.trim())}`;
}

export function businessCcReportsHref(storeId: string): string {
  return `/admin/store-reports?store_id=${encodeURIComponent(storeId.trim())}`;
}

/**
 * 입점 심사 목록 — 감사 v2 매장-4: 기본 거름(「처리 필요」)이면 승인된 매장이 안 보이므로 「전체」로 연다.
 * 입점 심사 목록의 「전체」 = 빈 `status=` (`useAdminListQuery` — 기본 상태가 있는 화면의 「전체」 표현).
 */
export function businessCcEntryReviewHref(storeNameOrSlug?: string): string {
  const q = String(storeNameOrSlug ?? "").trim();
  return q ? `/admin/stores?status=&q=${encodeURIComponent(q)}` : "/admin/stores?status=";
}

/** 감사 v2 매장-6 — 매장 쿠폰: 쿠폰 화면은 `store_id` 로 거른다 (`AdminStoreCouponControlPage` extras). */
export function businessCcCouponsHref(storeId: string): string {
  return `/admin/store-coupon-control?store_id=${encodeURIComponent(storeId.trim())}`;
}

export function businessCcFeePoliciesHref(): string {
  return "/admin/store-fee-policies";
}

/** 수수료 무료·감면 단독 화면 (DIPICK 어드민 감사 v2 §9) — 매장 허브 「감면 중」 줄에서 연다 */
export function businessCcFeeReliefsHref(): string {
  return "/admin/store-fee-reliefs";
}

export function businessCcDeliveryDistanceHref(): string {
  return "/admin/delivery-distance";
}

/**
 * LNK-3 — 매장 코인(포인트) 거래: 재무 거래 화면을 wallet·storeId 로 필터.
 * 재무 화면 필터 파서(`parseFinanceFilters`)는 `storeId` 를 읽는다 (`store_id` 는 무시됨).
 */
export function businessCcPointsHref(storeId: string): string {
  return `/admin/finance/transactions?wallet=COIN&storeId=${encodeURIComponent(storeId.trim())}`;
}

/** 매장 캐시 거래 — 재무 거래 화면 wallet=CASH + storeId 필터. */
export function businessCcCashTransactionsHref(storeId: string): string {
  return `/admin/finance/transactions?wallet=CASH&storeId=${encodeURIComponent(storeId.trim())}`;
}

/** LNK-1 — 매장 광고: 통합 광고 화면을 store_id 로 필터. */
export function businessCcAdvertisingHref(storeId: string): string {
  return `/admin/advertising/ads?advertiser=${encodeURIComponent(storeId.trim())}`;
}

/** LNK-2 — 매장 문의 목록 (store_id 필터). */
export function businessCcInquiriesHref(storeId: string): string {
  return `/admin/store-inquiries?store_id=${encodeURIComponent(storeId.trim())}`;
}

/**
 * CUT E — Store ops hub cross-links.
 * 감사 v2 정산-1: 재무 화면(`AdminFinanceSettlementView`)은 `store`(매장 id)와 `tab`만 읽는다 — `storeId` 는 무시되어
 * 전체 재무가 열렸다. 매장 탭(`tab=store`)에서 이 매장 하나를 연다.
 */
export function businessCcFinanceHref(storeId: string): string {
  return `/admin/finance?tab=store&store=${encodeURIComponent(storeId.trim())}`;
}

/**
 * ARO-OPS-UX-002-B3 — Store Financial Statement workspace.
 * `businessCcFinanceHref` 와 같은 화면 — 매장 허브에서는 「매장 재무」 링크 하나만 노출한다.
 */
export function businessCcFinancialStatementHref(storeId: string): string {
  return businessCcFinanceHref(storeId);
}

export function businessCcCashChargesHref(): string {
  return "/admin/advertising/charges?charge=cash";
}

/** 배달 광고 처리 대기열(재무 명세 등 기존 호출부 유지). 매장 허브는 `businessCcAdvertisingHref` 사용. */
export function businessCcDeliveryAdsHref(storeId: string): string {
  return `/admin/advertising/ads?advertiser=${encodeURIComponent(storeId.trim())}`;
}

export function businessCcPartnerHref(): string {
  return "/admin/delivery-ads/partner";
}

export function businessCcSupportHref(storeId: string): string {
  return `/admin/support?filter=OWNER&search=${encodeURIComponent(storeId.trim())}`;
}

export function businessCcOwnerMemberHref(ownerUserId: string): string {
  return `/admin/users/${encodeURIComponent(ownerUserId.trim())}`;
}

export function businessCcPublicStoreHref(slug: string): string {
  return `/stores/${encodeURIComponent(slug.trim())}`;
}

export function businessCcTaxonomyHref(): string {
  return "/admin/stores/application-settings?menu=stores";
}

export function businessCcBackToStoreHref(storeId: string): string {
  return `/admin/business/${encodeURIComponent(storeId.trim())}`;
}
