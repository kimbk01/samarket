/**
 * Admin point-charge exact deeplinks — P0-B awareness CTA SSOT.
 *
 * Member Point → detail route.
 * Legacy store-point charge focus → Finance hub archive path (NO_NEW_WRITE).
 * Canonical Cash top-ups → 충전 승인 · 캐시 (`/admin/advertising/charges?charge=cash`).
 */

export function adminMemberPointChargeDetailHref(requestId: string): string {
  const id = String(requestId ?? "").trim();
  if (!id) return "/admin/advertising/charges?charge=point";
  return `/admin/point-charges/${encodeURIComponent(id)}`;
}

/** @deprecated Historical AST-002 store credit requests — mutations disabled (410). */
export function adminStorePointChargeFocusHref(requestId: string): string {
  const id = String(requestId ?? "").trim();
  if (!id) return "/admin/finance/transactions?wallet=COIN";
  return `/admin/finance/transactions?wallet=COIN&request=${encodeURIComponent(id)}`;
}

/** Canonical Cash top-up queue (AST-005). */
export function adminCashTopUpQueueHref(): string {
  return "/admin/advertising/charges?charge=cash";
}

export function parseAdminStorePointChargeFocusRequestId(
  searchParams: URLSearchParams | { get(name: string): string | null }
): string {
  return String(searchParams.get("request") ?? "").trim();
}
