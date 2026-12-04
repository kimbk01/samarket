/**
 * AD-P0-4 — Finance ↔ Ad bidirectional deep-links (no fake amounts).
 * Finance list/detail destinations own to `lib/finance/routes.ts`.
 */

import { buildStoreOrdersHref } from "@/lib/business/store-orders-tab";
import { DELIVERY_AD_ADMIN_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";
import {
  financeOrderHref,
  financeTransactionDetailHref,
  financeTransactionListHref,
  ownerFinanceSectionHref,
  type FinanceWalletParam,
} from "@/lib/finance/routes";


export type FinanceAdFamily =
  | "delivery_campaign"
  | "feed_request"
  | "feed_campaign"
  | "boost_order"
  | "platform_popup_campaign"
  | "platform_popup_owner_request"
  | "trade_post_ad_legacy"
  | "partner";

export function adminAdDetailHref(input: {
  family: FinanceAdFamily;
  id: string;
}): string | null {
  const id = input.id.trim();
  if (!id) return null;
  switch (input.family) {
    case "delivery_campaign":
      // 상품 종류(배너/매장 홍보)를 모른다 — 종류 판정 page 가 원장을 읽어 상세로 보낸다
      return DELIVERY_AD_ADMIN_ROUTES.detailByLookup(id);
    case "feed_request":
      return `/admin/advertising/ads/feed_member/${encodeURIComponent(id)}?edit=1`;
    case "feed_campaign":
      // 피드 캠페인은 회원 신청/운영/이벤트 종류를 원장으로 판정 (종류 판정 page)
      return `/admin/feed-ads/${encodeURIComponent(id)}/edit`;
    case "boost_order":
      return `/admin/advertising/history?orderId=${encodeURIComponent(id)}`;
    case "platform_popup_campaign":
      return `/admin/platform-popup/${encodeURIComponent(id)}`;
    case "platform_popup_owner_request":
      return `/admin/advertising/ads/popup_owner/${encodeURIComponent(id)}?edit=1`;
    case "trade_post_ad_legacy":
      return "/admin/advertising/ads?group=promotion&domain=trade";
    case "partner":
      return `/admin/delivery-ads/partner?id=${encodeURIComponent(id)}`;
    default:
      return null;
  }
}

function toWalletParam(wallet?: "point" | "coin" | "cash" | null): FinanceWalletParam | null {
  if (!wallet) return null;
  const u = wallet.toUpperCase();
  if (u === "POINT" || u === "COIN" || u === "CASH") return u;
  return null;
}

export function adminFinanceLedgerHref(input: {
  wallet?: "point" | "coin" | "cash";
  ledgerId?: string | null;
  storeId?: string | null;
  orderId?: string | null;
  adId?: string | null;
}): string {
  const filters = {
    wallet: toWalletParam(input.wallet),
    storeId: input.storeId ?? null,
    orderId: input.orderId ?? null,
    adId: input.adId ?? null,
  };
  const ledgerId = input.ledgerId?.trim();
  if (ledgerId) return financeTransactionDetailHref(ledgerId, filters);
  return financeTransactionListHref(filters);
}

export function ownerFinanceLedgerHref(input: {
  storeId: string;
  wallet?: "coin" | "cash";
  ledgerId?: string | null;
  orderId?: string | null;
  adId?: string | null;
}): string {
  const section = input.wallet === "cash" ? "cash" : "coin";
  return ownerFinanceSectionHref(input.storeId, section, {
    orderId: input.orderId ?? null,
    adId: input.adId ?? null,
    txId: input.ledgerId ?? null,
  });
}

/** Owner order detail = the orders hub with the order expanded (there is no /stores/owner/orders/[id] route). */
export function ownerOrderFinanceHref(storeId: string, orderId: string): string {
  return buildStoreOrdersHref({ storeId, orderId });
}

export function adminOrderFinanceHref(orderId: string, storeId?: string | null): string {
  return financeOrderHref(orderId, { storeId: storeId ?? null });
}

/** Map cash ledger related_type → ad family for deep-link. */
export function resolveAdFamilyFromCashRelated(
  relatedType: string,
  productKind?: string | null
): FinanceAdFamily | null {
  const t = String(relatedType ?? "").trim().toLowerCase();
  const kind = String(productKind ?? "").trim().toLowerCase();
  if (kind === "partner" || t.includes("partner")) return "partner";
  if (kind === "platform_popup" || t.includes("platform_popup")) {
    return t.includes("owner_request")
      ? "platform_popup_owner_request"
      : "platform_popup_campaign";
  }
  if (
    t.includes("delivery_ad") ||
    t.includes("store_paid_ad") ||
    t.includes("store_banner") ||
    t.includes("store_sponsored") ||
    kind === "store_sponsored" ||
    kind === "banner"
  ) {
    return "delivery_campaign";
  }
  return null;
}

export function resolveAdFamilyFromPointSource(source: string): FinanceAdFamily | null {
  const s = String(source ?? "").trim().toLowerCase();
  if (s.includes("feed_ad")) return "feed_request";
  if (s.includes("promotion") || s.includes("boost")) return "boost_order";
  if (s.includes("trade_post_ad") || s.includes("trade_ad")) return "trade_post_ad_legacy";
  return null;
}
