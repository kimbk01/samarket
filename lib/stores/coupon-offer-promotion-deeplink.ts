import { translateBy } from "@/lib/i18n/translate-by";

/**
 * Admin Promotion v1 — CTA deep link to Coupon Offer surface.
 * Push ≠ Instance issue. No new audience engine.
 */
export function buildCouponOfferPromotionDeepLink(input: {
  storeId: string;
  offerId: string;
  storeSlug?: string | null;
}): string {
  const offerId = input.offerId.trim();
  const slug = String(input.storeSlug ?? "").trim();
  if (slug) {
    return `/stores/${encodeURIComponent(slug)}?offer=${encodeURIComponent(offerId)}`;
  }
  return `/stores?storeId=${encodeURIComponent(input.storeId.trim())}&offer=${encodeURIComponent(offerId)}`;
}

export function buildAdminPromotionCreateHref(input: {
  storeId: string;
  offerId: string;
  storeSlug?: string | null;
  offerTitle?: string | null;
  /** Prefill language for the notification draft. Default: Korean (DEF-52). */
  ko?: boolean;
}): string {
  const deeplink = buildCouponOfferPromotionDeepLink(input);
  const ko = input.ko !== false;
  const title = String(input.offerTitle ?? "").trim() || translateBy(ko ? "ko" : "en", "stores_coupon_promo_default_title");
  const sp = new URLSearchParams({
    deeplink,
    title: title.slice(0, 80),
    body: translateBy(ko ? "ko" : "en", "stores_coupon_promo_body"),
    category: "marketing",
  });
  /** 플랫폼 감사 v3 §3-3: 실제 알림 만들기 화면 (`app/admin/notifications/create`) — 옛 `/campaigns/new` 는 404 */
  return `/admin/notifications/create?${sp.toString()}`;
}
