/**
 * Ads operator CTA / state presentation — wraps canonical adminActionAllowed.
 * No new lifecycle. Presentation + vocabulary only.
 */

import { type AdminDeliveryAdAction } from "@/lib/stores/advertising/admin-delivery-ad-contract";
import { formatAdsRemaining } from "@/lib/admin/ads-exposure/canonical-location-period";
import { translate, type MessageKey } from "@/lib/i18n/messages";

/** 언어 SSOT B4 — 불리언 언어 값으로 카탈로그 문구를 고른다(원래 `ko ? "…" : "…"` 와 같은 결과). */
function tx(ko: unknown, key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(ko ? "ko" : "en", key, vars);
}

export type AdsOperatorCta = {
  action: AdminDeliveryAdAction;
  labelKo: string;
  labelEn: string;
  requiresReason: boolean;
};

export function adsRemainingPeriodLabel(
  startAt: string | null | undefined,
  endAt: string | null | undefined,
  ko: boolean
): string {
  return formatAdsRemaining(startAt, endAt, Date.now(), ko).label;
}

export function adsPaymentLabel(
  fundingStatus: string | null | undefined,
  currency: "CASH" | "POINT" | "UNKNOWN" | "N_A",
  ko: boolean
): string {
  const f = String(fundingStatus ?? "").toUpperCase();
  if (f === "NONE" || f === "ADMIN_DIRECT" || currency === "N_A") {
    return tx(ko, "admin_domain_control_no_payment");
  }
  if (currency === "POINT") {
    return tx(ko, "admin_domain_control_point_billing");
  }
  if (f === "FUNDED") return tx(ko, "admin_domain_control_business_cash_funded");
  if (f === "REFUNDED") return tx(ko, "admin_domain_control_refunded");
  if (currency === "CASH") {
    if (f === "UNFUNDED") return tx(ko, "admin_domain_control_business_cash_pending");
    if (!f) return tx(ko, "admin_domain_control_business_cash_billing");
  }
  if (f === "UNFUNDED") return tx(ko, "admin_domain_control_payment_pending");
  if (!f) return tx(ko, "admin_domain_control_payment_unavailable");
  return tx(ko, "admin_domain_control_payment", { state: String(f) });
}
