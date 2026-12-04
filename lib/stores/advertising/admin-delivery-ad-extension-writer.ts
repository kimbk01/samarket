/**
 * Admin Delivery Ad period extension — PAID | ADMIN_FREE_COMPENSATION.
 * Uses existing quote SSOT + DB function admin_delivery_ad_extend (charge · end_at · snapshot · audit in one transaction).
 * No silent date-only paid exposure.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  BANNER_AD_CAMPAIGN_TABLE,
  STORE_SPONSORED_CAMPAIGN_TABLE,
} from "@/lib/stores/advertising/delivery-ad-domain";
import {
  calculateDeliveryAdExtensionQuote,
  DELIVERY_AD_EXTENSION_POLICY_TABLE,
  DELIVERY_AD_PARTNER_DISCOUNT_ELIGIBLE_STATUSES,
  DELIVERY_AD_PARTNER_MEMBERSHIP_TABLE,
  type DeliveryAdExtensionKind,
  type DeliveryAdExtensionPolicyRow,
} from "@/lib/stores/advertising/delivery-ad-commercial-contract";
import type { AdminDeliveryAdProduct } from "@/lib/stores/advertising/admin-delivery-ad-contract";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export type AdminDeliveryAdExtendKind = Extract<
  DeliveryAdExtensionKind,
  "PAID" | "ADMIN_FREE_COMPENSATION"
>;

export type AdminExtendDeliveryAdResult =
  | {
      ok: true;
      extensionKind: AdminDeliveryAdExtendKind;
      daysAdded: number;
      previousEndAt: string;
      newEndAt: string;
      amountMinor: number;
      currency: string;
      paymentStatus: "CHARGED" | "NOT_REQUIRED" | "FIRST_PARTY_NO_CHARGE";
      snapshotId: string;
      spendLedgerId: string | null;
    }
  | {
      ok: false;
      error: string;
      httpStatus: number;
      detail?: string;
    };

function tableFor(product: AdminDeliveryAdProduct): string {
  return product === "banner" ? BANNER_AD_CAMPAIGN_TABLE : STORE_SPONSORED_CAMPAIGN_TABLE;
}

function mapPolicy(raw: Record<string, unknown> | null): DeliveryAdExtensionPolicyRow | null {
  if (!raw) return null;
  return {
    extensionEnabled: raw.extension_enabled === true,
    additionalDayPriceMinor:
      raw.additional_day_price_minor == null ? null : Number(raw.additional_day_price_minor),
    currency: String(raw.currency ?? "PHP"),
    minimumExtensionDays: Number(raw.minimum_extension_days ?? 1),
    maximumExtensionDays: Number(raw.maximum_extension_days ?? 30),
    extensionUnitDays: Number(raw.extension_unit_days ?? 1),
  };
}

async function partnerDiscountPercent(
  sb: SupabaseClient,
  storeId: string | null
): Promise<number> {
  if (!storeId) return 0;
  const { data } = await sb
    .from(DELIVERY_AD_PARTNER_MEMBERSHIP_TABLE)
    .select("advertising_discount_percent_snapshot, status")
    .eq("store_id", storeId)
    .in("status", [...DELIVERY_AD_PARTNER_DISCOUNT_ELIGIBLE_STATUSES])
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return 0;
  return Number(
    (data as { advertising_discount_percent_snapshot?: number })
      .advertising_discount_percent_snapshot ?? 0
  );
}

/**
 * Extend campaign end_at with money/compensation semantics.
 * FREE silent policy path is NOT offered — only PAID or ADMIN_FREE_COMPENSATION (reason required).
 */
export async function adminExtendDeliveryAdCampaign(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    productKind: AdminDeliveryAdProduct;
    campaignId: string;
    expectedUpdatedAt: string;
    requestedDays: number;
    extensionKind: AdminDeliveryAdExtendKind;
    reason: string;
    idempotencyKey?: string | null;
  }
): Promise<AdminExtendDeliveryAdResult> {
  const adminUserId = input.adminUserId.trim();
  const reason = input.reason.trim();
  if (!adminUserId) return { ok: false, error: "missing_admin", httpStatus: 400 };
  if (!reason) return { ok: false, error: "reason_required", httpStatus: 400 };
  if (!Number.isInteger(input.requestedDays) || input.requestedDays < 1) {
    return { ok: false, error: "days_out_of_range", httpStatus: 400 };
  }

  const table = tableFor(input.productKind);
  const { data: row, error: loadErr } = await sb
    .from(table)
    .select(
      "id, lifecycle_status, start_at, end_at, updated_at, store_id, owner_user_id, campaign_source"
    )
    .eq("id", input.campaignId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: "db_error", httpStatus: 500, detail: dbErrorCode("load_failed", "[admin-delivery-ad-extension-writer]", loadErr) };
  if (!row?.id) return { ok: false, error: "campaign_not_found", httpStatus: 404 };
  if (String((row as { updated_at?: string }).updated_at) !== input.expectedUpdatedAt) {
    return { ok: false, error: "stale_updated_at", httpStatus: 409 };
  }

  const life = String((row as { lifecycle_status?: string }).lifecycle_status ?? "");
  if (
    !(
      life === "ACTIVE" ||
      life === "SCHEDULED" ||
      life === "PAUSED_OWNER" ||
      life === "PAUSED_ADMIN" ||
      life === "APPROVED"
    )
  ) {
    return { ok: false, error: "not_extendable", httpStatus: 409 };
  }

  const previousEndAt = String((row as { end_at?: string }).end_at ?? "");
  if (!previousEndAt) return { ok: false, error: "invalid_end", httpStatus: 409 };

  const campaignSource =
    String((row as { campaign_source?: string }).campaign_source ?? "OWNER_PAID") ===
    "DIBAY_FIRST_PARTY"
      ? "DIBAY_FIRST_PARTY"
      : "OWNER_PAID";

  if (input.extensionKind === "PAID" && campaignSource === "DIBAY_FIRST_PARTY") {
    return {
      ok: false,
      error: "first_party_use_compensation",
      httpStatus: 422,
      detail: "First-party campaigns use ADMIN_FREE_COMPENSATION only.",
    };
  }

  const { data: policyRaw, error: policyErr } = await sb
    .from(DELIVERY_AD_EXTENSION_POLICY_TABLE)
    .select("*")
    .limit(1)
    .maybeSingle();
  if (policyErr) {
    return { ok: false, error: "policy_unavailable", httpStatus: 503, detail: dbErrorCode("load_failed", "[admin-delivery-ad-extension-writer]", policyErr) };
  }
  const policy = mapPolicy((policyRaw as Record<string, unknown> | null) ?? null);
  if (!policy) {
    return { ok: false, error: "policy_unavailable", httpStatus: 503 };
  }

  const storeId =
    (row as { store_id?: string | null }).store_id != null
      ? String((row as { store_id: string }).store_id)
      : null;
  const discount = await partnerDiscountPercent(sb, storeId);
  const quote = calculateDeliveryAdExtensionQuote({
    previousEndAtIso: previousEndAt,
    requestedDays: input.requestedDays,
    policy,
    partnerDiscountPercent: discount,
    extensionKind: input.extensionKind,
  });
  if (!quote.ok) {
    return { ok: false, error: quote.error, httpStatus: 422 };
  }

  /**
   * 광고 감사 2026-12-01: 차감 · 기간 갱신 · 연장 기록 · 감사를 DB 함수 하나(한 트랜잭션)로 — 예전에는
   * ① 연장 키 문자열을 uuid 인자에 넣어 유료 연장이 항상 실패했고(그 함수는 초안 상태만 차감·첫 결제 금액만 씀)
   * ② 조건부 갱신의 바뀐 행 수를 보지 않아 다른 관리자가 먼저 바꿔도 「연장됨」으로 끝났고 ③ 차감 뒤 갱신이 따로 실행됐다.
   * 금액·새 종료 시각은 위 견적(calculateDeliveryAdExtensionQuote) 그대로 넘기고, 함수가 정책 켜짐·판·종료 시각을 다시 확인한다.
   */
  const { data: rpcData, error: rpcErr } = await sb.rpc("admin_delivery_ad_extend", {
    p_admin_id: adminUserId,
    p_product_kind: input.productKind,
    p_campaign_id: input.campaignId,
    p_expected_updated_at: input.expectedUpdatedAt,
    p_extension_kind: input.extensionKind,
    p_days: quote.daysAdded,
    p_previous_end_at: quote.previousEndAt,
    p_new_end_at: quote.newEndAt,
    p_amount_minor: input.extensionKind === "PAID" ? quote.finalExtensionAmountMinor : 0,
    p_unit_price_minor: quote.unitPriceMinorSnapshot,
    p_discount_percent: quote.partnerDiscountPercentSnapshot,
    p_currency: quote.currency,
    p_reason: reason,
    p_idempotency_key: (input.idempotencyKey ?? "").trim() || null,
  });
  if (rpcErr) return { ok: false, error: "db_error", httpStatus: 500, detail: dbErrorCode("save_failed", "[admin-delivery-ad-extension-writer]", rpcErr) };
  const r = (rpcData ?? {}) as {
    ok?: boolean;
    error?: string;
    payment_status?: "CHARGED" | "NOT_REQUIRED" | "FIRST_PARTY_NO_CHARGE";
    snapshot_id?: string;
    spend_ledger_id?: string | null;
  };
  if (r.ok !== true) {
    const code = String(r.error ?? "extend_failed");
    const httpStatus =
      code === "INSUFFICIENT_BUSINESS_CASH"
        ? 402
        : code === "stale_updated_at" || code === "not_extendable" || code === "already_extended"
          ? 409
          : code === "forbidden"
            ? 403
            : code === "campaign_not_found"
              ? 404
              : code === "extension_disabled" || code === "first_party_use_compensation" || code === "invalid_quote_amount"
                ? 422
                : 400;
    return { ok: false, error: code, httpStatus };
  }

  return {
    ok: true,
    extensionKind: input.extensionKind,
    daysAdded: quote.daysAdded,
    previousEndAt: quote.previousEndAt,
    newEndAt: quote.newEndAt,
    amountMinor: input.extensionKind === "PAID" ? quote.finalExtensionAmountMinor : 0,
    currency: quote.currency,
    paymentStatus: r.payment_status ?? "NOT_REQUIRED",
    snapshotId: String(r.snapshot_id ?? ""),
    spendLedgerId: r.spend_ledger_id ?? null,
  };
}
