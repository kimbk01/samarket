/**
 * Customer Commerce Hub — URL SSOT, legacy query translation, return chain.
 */
import { buyerStoreOrdersRedirectForLegacyQuery } from "@/lib/delivery/customer/buyer-store-order-routes";
import { parseStoreOrdersHubFilter } from "@/lib/delivery/customer/store-orders-hub-filter";

export const COMMERCE_HUB_TABS = ["orders", "coupons", "gifts"] as const;
export type CommerceHubTab = (typeof COMMERCE_HUB_TABS)[number];

export const GIFT_SUB_TABS = ["owned", "received", "sent", "used"] as const;
export type GiftSubTab = (typeof GIFT_SUB_TABS)[number];

export const COUPON_SUB_TABS = ["held", "used"] as const;
export type CouponSubTab = (typeof COUPON_SUB_TABS)[number];

const LEGACY_GIFT_TAB_MAP: Record<string, GiftSubTab> = {
  pending: "received",
  received: "received",
  sent: "sent",
  owned: "owned",
  available: "owned",
  redeemed: "used",
  used: "used",
};

export function isCommerceHubTab(v: string | null | undefined): v is CommerceHubTab {
  const x = String(v ?? "").trim().toLowerCase();
  return (COMMERCE_HUB_TABS as readonly string[]).includes(x);
}

export function normalizeCommerceHubTab(v: string | null | undefined): CommerceHubTab {
  return isCommerceHubTab(v) ? v : "orders";
}

export function normalizeGiftSubTab(v: string | null | undefined): GiftSubTab {
  const x = String(v ?? "").trim().toLowerCase();
  if ((GIFT_SUB_TABS as readonly string[]).includes(x)) return x as GiftSubTab;
  return LEGACY_GIFT_TAB_MAP[x] ?? "owned";
}

export function normalizeCouponSubTab(v: string | null | undefined): CouponSubTab {
  const x = String(v ?? "").trim().toLowerCase();
  if (x === "used" || x === "redeemed") return "used";
  return "held";
}

export type CommerceHubSearchParams = {
  tab?: string | null;
  giftTab?: string | null;
  couponTab?: string | null;
  expand?: string | null;
  orderFilter?: string | null;
  from?: string | null;
  refresh?: string | null;
};

export function hubOverviewHref(opts?: { from?: string | null }): string {
  /** Legacy name — bare activity now resolves to orders (no overview landing). */
  return canonicalHubHref("orders", { from: opts?.from ?? null });
}

export function canonicalHubHref(
  tab: CommerceHubTab,
  opts?: {
    giftTab?: GiftSubTab;
    couponTab?: CouponSubTab;
    expand?: string | null;
    orderFilter?: string | null;
    from?: string | null;
    refresh?: boolean;
  }
): string {
  /**
   * 디픽 S6(2026-12-05) — 주문 탭은 허브가 아니라 정본 `/mypage/store-orders`(목록·상세)로 바로 보낸다.
   * D17(2026-12-06) — 돌아갈 곳(`from`)·새로고침(`refresh`) 쿼리는 버리지 않고 그대로 붙인다.
   */
  if (tab === "orders") {
    const base = buyerStoreOrdersRedirectForLegacyQuery({
      expand: opts?.expand ?? null,
      orderFilter: opts?.orderFilter?.trim() ? parseStoreOrdersHubFilter(opts.orderFilter) : null,
    });
    const extra = new URLSearchParams();
    if (opts?.from?.trim()) extra.set("from", opts.from.trim());
    if (opts?.refresh) extra.set("refresh", "1");
    const extraQs = extra.toString();
    if (!extraQs) return base;
    return `${base}${base.includes("?") ? "&" : "?"}${extraQs}`;
  }
  const p = new URLSearchParams();
  p.set("tab", tab);
  if (tab === "gifts" && opts?.giftTab) p.set("giftTab", opts.giftTab);
  if (tab === "coupons" && opts?.couponTab) p.set("couponTab", opts.couponTab);
  if (opts?.expand?.trim()) p.set("expand", opts.expand.trim());
  if (opts?.orderFilter?.trim()) p.set("orderFilter", opts.orderFilter.trim());
  if (opts?.from?.trim()) p.set("from", opts.from.trim());
  if (opts?.refresh) p.set("refresh", "1");
  const qs = p.toString();
  return `/orders/activity?${qs}`;
}

export function deliveryDiscoveryHref(): string {
  return "/stores/browse";
}

export function giftMallHref(origin?: { from?: string | null }): string {
  const from = origin?.from?.trim();
  if (from === "delivery-activity") return "/stores/gift-mall?from=delivery-activity";
  return "/stores/gift-mall";
}

export function giftProductHref(productId: string, origin?: { from?: string | null; storeId?: string | null }): string {
  const base = `/stores/gift-mall/${encodeURIComponent(productId)}`;
  const p = new URLSearchParams();
  if (origin?.storeId?.trim()) p.set("storeId", origin.storeId.trim());
  if (origin?.from?.trim()) p.set("from", origin.from.trim());
  const qs = p.toString();
  return qs ? `${base}?${qs}` : base;
}

export function ownedGiftInstanceHref(
  instanceId: string,
  origin?: { from?: string | null; giftTab?: GiftSubTab }
): string {
  const base = `/mypage/gift-certificates/${encodeURIComponent(instanceId)}`;
  const p = new URLSearchParams();
  if (origin?.from?.trim()) p.set("from", origin.from.trim());
  if (origin?.giftTab) p.set("giftTab", origin.giftTab);
  const qs = p.toString();
  return qs ? `${base}?${qs}` : base;
}

/** Legacy `/orders` query → hub canonical params (does not handle tab=chat|purchases — page handles those). */
export function translateLegacyOrdersSearchParams(sp: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams();
  out.set("tab", "orders");
  const expand = sp.get("expand")?.trim();
  if (expand) out.set("expand", expand);
  const orderFilter = sp.get("orderFilter")?.trim();
  if (orderFilter) out.set("orderFilter", orderFilter);
  const from = sp.get("from")?.trim();
  if (from) out.set("from", from);
  return out;
}

export function translateLegacyCouponsSearchParams(sp: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams();
  out.set("tab", "coupons");
  out.set("couponTab", normalizeCouponSubTab(sp.get("couponTab") ?? sp.get("tab")));
  const from = sp.get("from")?.trim();
  if (from) out.set("from", from);
  return out;
}

export function translateLegacyGiftWalletSearchParams(sp: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams();
  out.set("tab", "gifts");
  const legacyTab = sp.get("giftTab") ?? sp.get("tab");
  out.set("giftTab", normalizeGiftSubTab(legacyTab));
  const from = sp.get("from")?.trim();
  if (from) out.set("from", from);
  return out;
}

export function parseCommerceHubTabParam(
  sp: URLSearchParams | null | undefined
): CommerceHubTab | null {
  const raw = sp?.get("tab");
  if (raw == null || !String(raw).trim()) return null;
  return isCommerceHubTab(raw) ? raw : null;
}

export function parseCommerceHubState(sp: URLSearchParams | null | undefined): {
  /** Bare `/orders/activity` defaults to orders — no overview landing. */
  tab: CommerceHubTab;
  giftTab: GiftSubTab;
  couponTab: CouponSubTab;
  expand: string | null;
  orderFilter: string | null;
  from: string | null;
  /** @deprecated Overview removed — always false. */
  isOverview: boolean;
} {
  const params = sp ?? new URLSearchParams();
  const tab = parseCommerceHubTabParam(params) ?? "orders";
  return {
    tab,
    giftTab: normalizeGiftSubTab(params.get("giftTab")),
    couponTab: normalizeCouponSubTab(params.get("couponTab")),
    expand: params.get("expand")?.trim() || null,
    orderFilter: params.get("orderFilter")?.trim() || null,
    from: params.get("from")?.trim() || null,
    isOverview: false,
  };
}

/** Hub root + legacy alias list surfaces (not instance detail). */
export function isCustomerCommerceHubPath(pathname: string | null | undefined): boolean {
  const p = (pathname ?? "").split("?")[0]?.trim().replace(/\/+$/, "") || "/";
  if (p === "/orders/activity") return true;
  /** `/orders` 는 디픽 S6 부터 서버 redirect 만 (주문 내역 정본 `/mypage/store-orders`) */
  if (p === "/mypage/coupons") return true;
  if (p === "/mypage/gift-certificates") return true;
  return false;
}

/** Gift mall + owned instance detail — canonical AppStickyHeader + safe-top SSOT. */
export function isCustomerGiftCommercePath(pathname: string | null | undefined): boolean {
  const p = (pathname ?? "").split("?")[0]?.trim().replace(/\/+$/, "") || "/";
  if (p === "/stores/gift-mall" || p.startsWith("/stores/gift-mall/")) return true;
  if (/^\/mypage\/gift-certificates\/[^/]+$/.test(p)) return true;
  return isCustomerCommerceHubPath(p);
}

export function resolveCommerceHubBackHref(pathname: string, from: string | null): string {
  const p = pathname.split("?")[0]?.trim() || "/";
  if (isCustomerCommerceHubPath(p)) {
    return from === "delivery-activity" ? "/orders/activity" : "/stores";
  }
  if (p.startsWith("/stores/gift-mall")) {
    return from === "delivery-activity" ? canonicalHubHref("gifts", { from }) : "/stores";
  }
  if (/^\/mypage\/gift-certificates\/[^/]+$/.test(p)) {
    return canonicalHubHref("gifts", {
      giftTab: normalizeGiftSubTab(new URLSearchParams(typeof window !== "undefined" ? window.location.search : "").get("giftTab")),
      from,
    });
  }
  return "/stores";
}
