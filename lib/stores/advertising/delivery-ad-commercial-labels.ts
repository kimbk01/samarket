
import { catalogPair } from "@/lib/i18n/catalog-pair";/**
 * P0-B — Customer-facing commercial placement labels (Admin/Owner presentation).
 * Maps inventory_key → human copy. Does not own exposure max/interval.
 */

/** Launch human labels (Recovery Audit) — never expose inventory keys as primary copy. */
export const DELIVERY_AD_COMMERCIAL_PLACEMENT_LABELS = {
  STORES_HOME_FEED: catalogPair("stores_delivery_home_store_ads"),
  STORES_CATEGORY_FEED: catalogPair("stores_category_store_ads"),
  STORES_HOME_HERO: catalogPair("stores_delivery_home_top_banner"),
  STORES_SEARCH_TOP: catalogPair("stores_search_results_top_banner"),
} as const;

export type DeliveryAdCommercialPlacementKey =
  keyof typeof DELIVERY_AD_COMMERCIAL_PLACEMENT_LABELS;

export function isDeliveryAdCommercialPlacementKey(
  value: string
): value is DeliveryAdCommercialPlacementKey {
  return Object.prototype.hasOwnProperty.call(DELIVERY_AD_COMMERCIAL_PLACEMENT_LABELS, value);
}

export function deliveryAdCommercialPlacementLabel(
  inventoryKey: string,
  lang: "ko" | "en"
): string {
  if (!isDeliveryAdCommercialPlacementKey(inventoryKey)) return inventoryKey;
  return DELIVERY_AD_COMMERCIAL_PLACEMENT_LABELS[inventoryKey][lang];
}

/** PHP minor units (centavos) → 「₱1,235」 정수 PHP (Owner 2026-12-02 센타보 없음 · 0.5 는 0 에서 먼 쪽). */
export function formatDeliveryAdPhpMinor(amountMinor: number | null | undefined): string {
  if (amountMinor == null || !Number.isInteger(amountMinor)) return "—";
  const r = Math.round(Math.abs(amountMinor) / 100);
  return `${amountMinor < 0 && r > 0 ? "-" : ""}₱${r.toLocaleString("en-PH")}`;
}

/** 입력칸 기본값 — 센타보 → 정수 PHP 글자 (쉼표 없음). 값 없음 = "". */
export function deliveryAdMinorToWholePhpInput(amountMinor: number | null | undefined): string {
  if (amountMinor == null || !Number.isFinite(amountMinor)) return "";
  return String(Math.round(amountMinor / 100));
}

/** 관리자 금액 입력 — **정수 PHP 만** (예: "150") → minor. 소수점·센타보는 거절 (Owner 2026-12-02). Fail closed. */
export function parseDeliveryAdPhpMajorToMinor(raw: string): number | null {
  const t = raw.trim().replace(/,/g, "");
  if (!/^\d+$/.test(t)) return null;
  const major = Number(t);
  if (!Number.isSafeInteger(major) || major < 0) return null;
  return major * 100;
}
