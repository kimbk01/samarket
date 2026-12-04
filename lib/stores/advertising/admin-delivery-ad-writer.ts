/**
 * CUT F — Admin Delivery Ads mutation writer (service-role → admin_delivery_ad_transition).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  adminActionAllowed,
  adminActionRequiresReason,
  DELIVERY_AD_USE_END_WITH_FAULT_CODE,
  isAdminDeliveryAdAction,
  isDeliveryAdInProgressLifecycle,
  isAdminDeliveryAdProduct,
  resolveApprovedGoLiveStatus,
  validateAdminDeliveryAdSchedule,
  type AdminDeliveryAdAction,
  type AdminDeliveryAdProduct,
} from "@/lib/stores/advertising/admin-delivery-ad-contract";
import {
  BANNER_AD_CAMPAIGN_TABLE,
  STORE_SPONSORED_CAMPAIGN_TABLE,
} from "@/lib/stores/advertising/delivery-ad-domain";
import {
  BANNER_AD_DB_SURFACE,
  INVENTORY_KEY_TO_BANNER_DB_SURFACE,
} from "@/lib/stores/advertising/delivery-ad-placement";
import {
  DELIVERY_AD_AUDIT_LOG_TABLE,
  type DeliveryAdHistoryFlags,
} from "@/lib/stores/advertising/delivery-ad-audit";
import { adminDeleteDeliveryAdDraftGuarded } from "@/lib/stores/advertising/admin-delivery-ad-delete";
import { validateDeliveryFirstPartyBannerDestination } from "@/lib/destination/delivery-banner-destination";
import type { DeliveryAdLifecycleStatus } from "@/lib/stores/advertising/delivery-ad-lifecycle";
import {
  validateOwnerBannerInventory,
  validateOwnerBannerCreativeAspect,
  validateOwnerBannerCta,
  resolveOwnerBannerCtaHref,
  OWNER_BANNER_CTA_TARGET_TO_LABEL_KEY,
} from "@/lib/stores/advertising/owner-banner-contract";
import { validateOwnerInventorySelection } from "@/lib/stores/advertising/owner-store-sponsored-contract";
import { simplifyAspectRatio } from "@/lib/stores/advertising/delivery-ad-creative";
import { safeFanOutDeliveryAdLifecycleAudit } from "@/lib/stores/advertising/delivery-ad-operations-lifecycle-fanout";
import {
  evaluateDeliveryBannerPublishReadiness,
  isDeliveryBannerDestinationReady,
} from "@/lib/stores/advertising/delivery-ad-banner-creative-readiness";
import { OWNER_BANNER_ADMIN_PRODUCTION_PENDING_ASSET } from "@/lib/stores/advertising/owner-delivery-ad-commercial-bind";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export const CUT_F_ADMIN_TRANSACTIONAL_MUTATION = {
  authority: "admin_delivery_ad_transition",
  sequentialCompensationForbidden: true,
  legacyAdminWriters: "disabled_mutation",
} as const;

/** V3-04 DEF-5 — 반려 + 비즈캐시 환불 단일 트랜잭션 RPC. */
export const ADMIN_DELIVERY_AD_REJECT_WITH_REFUND_RPC = "admin_delivery_ad_reject_with_refund" as const;

function isMissingRpcError(err: { code?: string | null; message?: string | null }): boolean {
  return (
    err.code === "PGRST202" ||
    err.code === "42883" ||
    /could not find the function/i.test(String(err.message ?? ""))
  );
}

export type AdminDeliveryAdWriterError =
  | "forbidden"
  | "invalid_product"
  | "invalid_action"
  | "campaign_not_found"
  | "illegal_transition"
  | "reason_required"
  | "stale_lifecycle"
  | "stale_updated_at"
  | "delete_not_allowed"
  | "delete_blocked_funding_secured"
  /** AL-01 — 초안이 아님 · 운영자 직접 등록이 아님 (삭제 규칙 §4-3). */
  | "not_draft"
  | "not_admin_direct"
  | "invalid_schedule"
  | "invalid_inventory"
  | "future_inventory"
  | "creative_not_ready"
  | "destination_not_ready"
  | "funding_required"
  | "use_extension_flow"
  /** D-03 — 진행 중 강제 종료 거부 → 귀책·환급 종료를 쓴다. */
  | "use_end_with_fault"
  /** D-09 — 목적지가 계약 3종·이 매장이 아님. */
  | "invalid_destination"
  | "capacity_full"
  /** R-12: 자리 확인 조회 실패(판매 막음) — 「자리 가득」과 구분 */
  | "capacity_check_failed"
  | "reject_refund_failed"
  /** ADS-01 — 승인 시점에 원 신청 기간이 이미 끝남. */
  | "period_expired"
  /** ADS-11 — 재개 시점에 기간이 이미 끝남. */
  | "period_ended"
  /** AD2-11 — 삭제 DB 함수 없음 · 삭제 실패. */
  | "rpc_missing"
  | "delete_failed"
  | "db_error"
  | "rpc_failed";

export type AdminTransitionResult =
  | {
      ok: true;
      campaignId: string;
      from: DeliveryAdLifecycleStatus;
      to: DeliveryAdLifecycleStatus;
      action: AdminDeliveryAdAction;
      /** Present for lifecycle RPC transitions (CUT 3-B fan-out). Absent for delete_safe_draft. */
      auditId?: string;
    }
  | { ok: false; error: AdminDeliveryAdWriterError; detail?: string };

/**
 * ADS-01 (D-19) — 승인 RPC 기간 재계산 미리보기: start = max(now, 요청 시작), 길이 유지.
 * (ADS-02 로 OWNER_PAID 기간 길이 = 스냅샷 기간이므로 RPC 결과와 같다.)
 */
export function deliveryAdApprovalWindowPreview(input: {
  startAt: string;
  endAt: string;
  nowMs?: number;
}): { startAt: string; endAt: string } {
  const nowMs = input.nowMs ?? Date.now();
  const startMs = Date.parse(input.startAt);
  const endMs = Date.parse(input.endAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= nowMs) {
    return { startAt: input.startAt, endAt: input.endAt };
  }
  return {
    startAt: new Date(nowMs).toISOString(),
    endAt: new Date(nowMs + (endMs - startMs)).toISOString(),
  };
}

function tableFor(product: AdminDeliveryAdProduct): string {
  return product === "banner" ? BANNER_AD_CAMPAIGN_TABLE : STORE_SPONSORED_CAMPAIGN_TABLE;
}

function mapRpcError(raw: unknown): AdminDeliveryAdWriterError {
  const e = typeof raw === "string" ? raw : "";
  if (
    e === "forbidden" ||
    e === "invalid_product" ||
    e === "invalid_action" ||
    e === "campaign_not_found" ||
    e === "illegal_transition" ||
    e === "reason_required" ||
    e === "stale_lifecycle" ||
    e === "stale_updated_at" ||
    e === "creative_not_ready" ||
    e === "destination_not_ready" ||
    e === "funding_required" ||
    e === "capacity_full" ||
    e === "reject_refund_failed" ||
    e === "period_expired" ||
    e === "period_ended" ||
    e === "db_error"
  ) {
    return e;
  }
  return "rpc_failed";
}

async function loadBannerPublishGate(
  sb: SupabaseClient,
  campaignId: string
): Promise<
  | { ok: true }
  | { ok: false; error: AdminDeliveryAdWriterError; detail?: string }
> {
  const { data: row, error } = await sb
    .from(BANNER_AD_CAMPAIGN_TABLE)
    .select("id, image_url, cta_href, creative_id")
    .eq("id", campaignId)
    .maybeSingle();
  if (error) return { ok: false, error: "db_error", detail: dbErrorCode("load_failed", "[admin-delivery-ad-writer]", error) };
  if (!row) return { ok: false, error: "campaign_not_found" };

  let assetPath = String((row as { image_url?: string }).image_url ?? "").trim();
  const creativeId = (row as { creative_id?: string | null }).creative_id;
  if (creativeId) {
    const { data: creative } = await sb
      .from("delivery_ad_creatives")
      .select("asset_path")
      .eq("id", String(creativeId))
      .maybeSingle();
    const fromCreative = String(
      (creative as { asset_path?: string } | null)?.asset_path ?? ""
    ).trim();
    if (fromCreative) assetPath = fromCreative;
  }

  const readiness = evaluateDeliveryBannerPublishReadiness({
    creativeAssetPath: assetPath,
    ctaHref: (row as { cta_href?: string | null }).cta_href,
  });
  if (!readiness.creativeReady) {
    return {
      ok: false,
      error: "creative_not_ready",
      detail: readiness.reasons.join(","),
    };
  }
  if (!readiness.destinationReady) {
    return {
      ok: false,
      error: "destination_not_ready",
      detail: readiness.reasons.join(","),
    };
  }
  return { ok: true };
}

async function loadBannerInventoryKeys(
  sb: SupabaseClient,
  campaignId: string
): Promise<string[]> {
  const { data: links } = await sb
    .from("delivery_banner_campaign_inventories")
    .select("inventory_id, delivery_ad_inventories(key)")
    .eq("campaign_id", campaignId);
  const keys: string[] = [];
  for (const row of (links ?? []) as Record<string, unknown>[]) {
    const inv = row.delivery_ad_inventories as { key?: string } | { key?: string }[] | null;
    const key = Array.isArray(inv) ? inv[0]?.key : inv?.key;
    if (key && !keys.includes(String(key))) keys.push(String(key));
  }
  return keys;
}

export async function adminTransitionDeliveryAdCampaign(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    productKind: AdminDeliveryAdProduct;
    campaignId: string;
    action: AdminDeliveryAdAction;
    expectedLifecycle: DeliveryAdLifecycleStatus;
    expectedUpdatedAt: string;
    reason?: string | null;
    ownerVisibleNotes?: string | null;
  }
): Promise<AdminTransitionResult> {
  if (!isAdminDeliveryAdProduct(input.productKind)) {
    return { ok: false, error: "invalid_product" };
  }
  if (!isAdminDeliveryAdAction(input.action) || input.action === "delete_safe_draft") {
    return { ok: false, error: "invalid_action" };
  }
  if (input.action === "terminate" && isDeliveryAdInProgressLifecycle(input.expectedLifecycle)) {
    // D-03 — 진행 중 강제 종료는 환급 없이 끝나므로 거부한다. 귀책·환급 미리보기가 있는 「종료」를 쓴다.
    return { ok: false, error: DELIVERY_AD_USE_END_WITH_FAULT_CODE };
  }
  if (!adminActionAllowed(input.action, input.expectedLifecycle)) {
    return { ok: false, error: "illegal_transition" };
  }
  if (adminActionRequiresReason(input.action) && !String(input.reason ?? "").trim()) {
    return { ok: false, error: "reason_required" };
  }

  if (input.productKind === "banner" && input.action === "approve") {
    const gate = await loadBannerPublishGate(sb, input.campaignId);
    if (!gate.ok) return gate;
    const { data: sched } = await sb
      .from(tableFor("banner"))
      .select("start_at, end_at")
      .eq("id", input.campaignId)
      .maybeSingle();
    if (sched?.start_at && sched?.end_at) {
      const { assertDeliveryBannerCapacityAvailable, loadBannerCampaignPlacement } = await import(
        "@/lib/admin/ads-exposure/capacity-gate"
      );
      // ADS-01 — 승인 RPC 가 기간을 승인 시점 기준으로 다시 잡으므로 용량도 이동된 기간으로 확인한다.
      const window = deliveryAdApprovalWindowPreview({
        startAt: String(sched.start_at),
        endAt: String(sched.end_at),
      });
      // B-04 — 캠페인의 실제 지면·업종 대상으로 수용량 확인 (HERO 고정 제거).
      const placement = await loadBannerCampaignPlacement(sb, input.campaignId);
      const cap = await assertDeliveryBannerCapacityAvailable(sb, {
        startAt: window.startAt,
        endAt: window.endAt,
        excludeCampaignId: input.campaignId,
        inventoryKey: placement?.inventoryKey ?? "STORES_HOME_HERO",
        browseTarget: placement?.browseTarget ?? null,
      });
      if (!cap.ok) {
        return {
          ok: false,
          error: cap.error === "capacity_check_failed" ? "capacity_check_failed" : "capacity_full",
          detail: cap.messageKo,
        };
      }
    }
  }

  const reason = input.reason?.trim() || null;
  const ownerVisibleNotes = input.ownerVisibleNotes?.trim() || input.reason?.trim() || null;

  // V3-04 DEF-5 (O-9): 반려 = 상태 전이 + 캐시 환불 한 트랜잭션 (원자 함수만 — 2단계 폴백 없음).
  // 함수가 없는 DB 에서는 반려하지 않고 오류를 돌려준다 (환불 누락·이중 상태 방지).
  const atomicReject = input.action === "reject";
  const rpc: { data: unknown; error: { code?: string; message: string } | null } = atomicReject
    ? await sb.rpc(ADMIN_DELIVERY_AD_REJECT_WITH_REFUND_RPC, {
        p_admin_user_id: input.adminUserId,
        p_product_kind: input.productKind,
        p_campaign_id: input.campaignId,
        p_expected_lifecycle: input.expectedLifecycle,
        p_expected_updated_at: input.expectedUpdatedAt,
        p_reason: reason,
        p_owner_visible_notes: ownerVisibleNotes,
      })
    : await sb.rpc("admin_delivery_ad_transition", {
        p_admin_user_id: input.adminUserId,
        p_product_kind: input.productKind,
        p_campaign_id: input.campaignId,
        p_action: input.action,
        p_expected_lifecycle: input.expectedLifecycle,
        p_expected_updated_at: input.expectedUpdatedAt,
        p_reason: reason,
        p_owner_visible_notes: ownerVisibleNotes,
      });
  const { data, error } = rpc;

  if (error) {
    return {
      ok: false,
      error: "rpc_failed",
      detail:
        atomicReject && isMissingRpcError(error)
          ? `${ADMIN_DELIVERY_AD_REJECT_WITH_REFUND_RPC}_missing`
          : dbErrorCode("save_failed", "[admin-delivery-ad-writer]", error),
    };
  }
  const payload = data as Record<string, unknown> | null;
  if (!payload || payload.ok !== true) {
    if (atomicReject && payload?.error === "refund_failed") {
      // 환불 실패 → DB 에서 반려까지 롤백됨. 캠페인 상태는 그대로.
      return {
        ok: false,
        error: "reject_refund_failed",
        detail: typeof payload?.detail === "string" ? payload.detail : undefined,
      };
    }
    return {
      ok: false,
      error: mapRpcError(payload?.error),
      detail: typeof payload?.detail === "string" ? payload.detail : undefined,
    };
  }

  const auditId = typeof payload.audit_id === "string" ? payload.audit_id : null;
  if (!auditId) {
    return { ok: false, error: "db_error", detail: "missing_audit_id" };
  }

  // CUT 3-B — after durable audit; fan-out failure must not imply campaign rollback
  await safeFanOutDeliveryAdLifecycleAudit(sb, auditId);

  return {
    ok: true,
    campaignId: String(payload.campaign_id),
    from: String(payload.from) as DeliveryAdLifecycleStatus,
    to: String(payload.to) as DeliveryAdLifecycleStatus,
    action: input.action,
    auditId,
  };
}

/**
 * AL-01 — 예전 이름 유지(공통 광고 화면 route 호환). 판정·삭제는 `adminDeleteDeliveryAdDraftGuarded` 하나로 한다.
 * 호출하는 쪽이 넘기던 `history` 는 쓰지 않는다 — 서버가 노출·결제·문의·감사 이력을 직접 센다.
 */
export async function adminDeleteSafeDraftDeliveryAdCampaign(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    productKind: AdminDeliveryAdProduct;
    campaignId: string;
    expectedLifecycle: DeliveryAdLifecycleStatus;
    expectedUpdatedAt: string;
    /** @deprecated 무시됨 — 서버가 이력을 센다. */
    history?: DeliveryAdHistoryFlags;
    /** 관리자 처리 사유 (R2) — 삭제 감사 행 reason 에 남긴다. */
    reason?: string | null;
  }
): Promise<AdminTransitionResult> {
  const res = await adminDeleteDeliveryAdDraftGuarded(sb, {
    adminUserId: input.adminUserId,
    productKind: input.productKind,
    campaignId: input.campaignId,
    expectedLifecycle: input.expectedLifecycle,
    expectedUpdatedAt: input.expectedUpdatedAt,
    reason: input.reason ?? null,
  });
  if (!res.ok) return { ok: false, error: res.error as AdminDeliveryAdWriterError };
  return {
    ok: true,
    campaignId: res.campaignId,
    from: input.expectedLifecycle,
    to: input.expectedLifecycle,
    action: "delete_safe_draft",
  };
}

export const BC_DELIVERY_AD_REFUND_ORPHAN_DRAFT_RPC =
  "business_cash_delivery_ad_refund_orphan_draft" as const;

export type AdminRefundOrphanFundingError =
  | "forbidden"
  | "not_admin"
  | "reason_required"
  | "not_found"
  | "not_secured"
  | "not_orphan"
  | "invalid_product"
  | "rpc_missing"
  | "rpc_failed";

export type AdminRefundOrphanFundingResult =
  | { ok: true; idempotent: boolean; refundedMinor: number }
  | { ok: false; error: AdminRefundOrphanFundingError; detail?: string };

const REFUND_ORPHAN_RPC_ERRORS = new Set<AdminRefundOrphanFundingError>([
  "forbidden",
  "not_admin",
  "reason_required",
  "not_found",
  "not_secured",
  "not_orphan",
]);

/**
 * F-09 — refund a SECURED canonical Cash funding whose campaign is still DRAFT (orphan after a
 * failed submit transition). Single DB TX in RPC: locks funding → campaign, credits Cash with
 * idempotency key bc_refund:{kind}:{id}, writes delivery_ad_audit_logs.
 */
export async function adminRefundOrphanDeliveryAdFunding(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    productKind: AdminDeliveryAdProduct;
    campaignId: string;
    reason: string | null | undefined;
  }
): Promise<AdminRefundOrphanFundingResult> {
  if (!isAdminDeliveryAdProduct(input.productKind)) {
    return { ok: false, error: "invalid_product" };
  }
  const reason = String(input.reason ?? "").trim();
  if (!reason) return { ok: false, error: "reason_required" };

  const { data, error } = await sb.rpc(BC_DELIVERY_AD_REFUND_ORPHAN_DRAFT_RPC, {
    p_admin_user_id: input.adminUserId,
    p_application_id: input.campaignId,
    p_product_kind: input.productKind,
    p_reason: reason,
  });
  if (error) {
    if (/does not exist|Could not find the function|schema cache/i.test(String(error.message))) {
      return { ok: false, error: "rpc_missing", detail: dbErrorCode("save_failed", "[admin-delivery-ad-writer]", error) };
    }
    return { ok: false, error: "rpc_failed", detail: dbErrorCode("save_failed", "[admin-delivery-ad-writer]", error) };
  }
  const row = (data ?? {}) as { ok?: unknown; error?: unknown; idempotent?: unknown; refunded_minor?: unknown };
  if (row.ok !== true) {
    const code = String(row.error ?? "") as AdminRefundOrphanFundingError;
    return REFUND_ORPHAN_RPC_ERRORS.has(code)
      ? { ok: false, error: code }
      : { ok: false, error: "rpc_failed", detail: String(row.error ?? "unknown") };
  }
  return {
    ok: true,
    idempotent: row.idempotent === true,
    refundedMinor: Math.trunc(Number(row.refunded_minor) || 0),
  };
}

/** Admin schedule edit (operational). Review-affecting if campaign already approved+. */
export async function adminUpdateDeliveryAdSchedule(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    productKind: AdminDeliveryAdProduct;
    campaignId: string;
    expectedUpdatedAt: string;
    startAt: string;
    endAt: string;
    reason?: string | null;
  }
): Promise<{ ok: true } | { ok: false; error: AdminDeliveryAdWriterError; detail?: string }> {
  const schedule = validateAdminDeliveryAdSchedule({
    startAtIso: input.startAt,
    endAtIso: input.endAt,
  });
  if (!schedule.ok) {
    return { ok: false, error: "invalid_schedule", detail: schedule.error };
  }

  const table = tableFor(input.productKind);
  const { data: row, error: loadErr } = await sb
    .from(table)
    .select("id, lifecycle_status, start_at, end_at, updated_at")
    .eq("id", input.campaignId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: "db_error", detail: dbErrorCode("load_failed", "[admin-delivery-ad-writer]", loadErr) };
  if (!row) return { ok: false, error: "campaign_not_found" };
  if (String(row.updated_at) !== input.expectedUpdatedAt) {
    return { ok: false, error: "stale_updated_at" };
  }

  const prevEndMs = row.end_at ? Date.parse(String(row.end_at)) : NaN;
  const nextEndMs = Date.parse(schedule.endAt);
  const life = String(row.lifecycle_status ?? "");
  const extendableLife =
    life === "ACTIVE" ||
    life === "SCHEDULED" ||
    life === "PAUSED_OWNER" ||
    life === "PAUSED_ADMIN" ||
    life === "APPROVED";
  if (
    extendableLife &&
    Number.isFinite(prevEndMs) &&
    Number.isFinite(nextEndMs) &&
    nextEndMs > prevEndMs
  ) {
    return {
      ok: false,
      error: "use_extension_flow",
      detail:
        "Extending end_at requires Admin extension (PAID or compensation) — not schedule save.",
    };
  }

  if (input.productKind === "banner") {
    const { assertDeliveryBannerCapacityAvailable, loadBannerCampaignPlacement } = await import(
      "@/lib/admin/ads-exposure/capacity-gate"
    );
    // B-04 — 캠페인의 실제 지면·업종 대상으로 수용량 확인 (HERO 고정 제거).
    const placement = await loadBannerCampaignPlacement(sb, input.campaignId);
    const cap = await assertDeliveryBannerCapacityAvailable(sb, {
      startAt: schedule.startAt,
      endAt: schedule.endAt,
      excludeCampaignId: input.campaignId,
      inventoryKey: placement?.inventoryKey ?? "STORES_HOME_HERO",
      browseTarget: placement?.browseTarget ?? null,
    });
    if (!cap.ok) {
      return { ok: false, error: cap.error === "capacity_check_failed" ? "capacity_check_failed" : "capacity_full", detail: cap.messageKo };
    }
  }

  const { error: updErr } = await sb
    .from(table)
    .update({
      start_at: schedule.startAt,
      end_at: schedule.endAt,
      updated_by_user_id: input.adminUserId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.campaignId)
    .eq("updated_at", input.expectedUpdatedAt);
  if (updErr) return { ok: false, error: "db_error", detail: dbErrorCode("save_failed", "[admin-delivery-ad-writer]", updErr) };

  await sb.from(DELIVERY_AD_AUDIT_LOG_TABLE).insert({
    product_kind: input.productKind,
    campaign_id: input.campaignId,
    actor_type: "admin",
    actor_user_id: input.adminUserId,
    action: "updated",
    reason: input.reason?.trim() || null,
    before_json: { start_at: row.start_at, end_at: row.end_at },
    after_json: { start_at: schedule.startAt, end_at: schedule.endAt, field: "schedule" },
  });

  return { ok: true };
}

export async function adminUpdateDeliveryAdInventory(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    productKind: AdminDeliveryAdProduct;
    campaignId: string;
    expectedUpdatedAt: string;
    inventoryKey: string;
    reason?: string | null;
  }
): Promise<{ ok: true } | { ok: false; error: AdminDeliveryAdWriterError; detail?: string }> {
  if (input.productKind === "banner") {
    const v = validateOwnerBannerInventory(input.inventoryKey);
    if (!v.ok) {
      return {
        ok: false,
        error: v.error === "future_inventory" ? "future_inventory" : "invalid_inventory",
      };
    }
  } else {
    const v = validateOwnerInventorySelection([input.inventoryKey]);
    if (!v.ok) {
      return { ok: false, error: "invalid_inventory" };
    }
  }

  const table = tableFor(input.productKind);
  const { data: row, error: loadErr } = await sb
    .from(table)
    .select("id, updated_at")
    .eq("id", input.campaignId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: "db_error", detail: dbErrorCode("load_failed", "[admin-delivery-ad-writer]", loadErr) };
  if (!row) return { ok: false, error: "campaign_not_found" };
  if (String(row.updated_at) !== input.expectedUpdatedAt) {
    return { ok: false, error: "stale_updated_at" };
  }

  const { data: inv, error: invErr } = await sb
    .from("delivery_ad_inventories")
    .select("id, key")
    .eq("key", input.inventoryKey)
    .eq("is_active", true)
    .maybeSingle();
  if (invErr || !inv) return { ok: false, error: "invalid_inventory" };

  const junction =
    input.productKind === "banner"
      ? "delivery_banner_campaign_inventories"
      : "delivery_store_sponsored_campaign_inventories";

  await sb.from(junction).delete().eq("campaign_id", input.campaignId);
  const { error: jErr } = await sb.from(junction).insert({
    campaign_id: input.campaignId,
    inventory_id: inv.id,
    priority: 0,
  });
  if (jErr) return { ok: false, error: "db_error", detail: dbErrorCode("save_failed", "[admin-delivery-ad-writer]", jErr) };

  if (input.productKind === "banner") {
    const surface =
      INVENTORY_KEY_TO_BANNER_DB_SURFACE[input.inventoryKey] ?? BANNER_AD_DB_SURFACE;
    await sb
      .from(table)
      .update({
        surface,
        updated_by_user_id: input.adminUserId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.campaignId);
  } else {
    const placement =
      input.inventoryKey === "STORES_HOME_FEED" ? "stores_home" : "stores_browse";
    await sb
      .from(table)
      .update({
        placement,
        updated_by_user_id: input.adminUserId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.campaignId);
  }

  await sb.from(DELIVERY_AD_AUDIT_LOG_TABLE).insert({
    product_kind: input.productKind,
    campaign_id: input.campaignId,
    actor_type: "admin",
    actor_user_id: input.adminUserId,
    action: "inventory_changed",
    reason: input.reason?.trim() || null,
    before_json: null,
    after_json: { inventory_key: input.inventoryKey },
  });

  return { ok: true };
}

/** Admin Banner creative replace — new version row + supersedes (no overwrite). */
export async function adminReplaceBannerCreative(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    campaignId: string;
    expectedUpdatedAt: string;
    assetPath: string;
    sourceWidth: number;
    sourceHeight: number;
    headline?: string | null;
    subcopy?: string | null;
    reason?: string | null;
  }
): Promise<
  | { ok: true; creativeId: string; version: number }
  | { ok: false; error: AdminDeliveryAdWriterError; detail?: string }
> {
  const assetPath = String(input.assetPath ?? "").trim();
  if (!assetPath) return { ok: false, error: "db_error", detail: "empty_asset_path" };
  if (assetPath === OWNER_BANNER_ADMIN_PRODUCTION_PENDING_ASSET) {
    return { ok: false, error: "creative_not_ready", detail: "placeholder_forbidden" };
  }

  const { data: row, error: loadErr } = await sb
    .from(BANNER_AD_CAMPAIGN_TABLE)
    .select("id, store_id, owner_user_id, creative_id, updated_at, lifecycle_status, image_url")
    .eq("id", input.campaignId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: "db_error", detail: dbErrorCode("load_failed", "[admin-delivery-ad-writer]", loadErr) };
  if (!row) return { ok: false, error: "campaign_not_found" };
  if (String(row.updated_at) !== input.expectedUpdatedAt) {
    return { ok: false, error: "stale_updated_at" };
  }

  const inventoryKeys = await loadBannerInventoryKeys(sb, input.campaignId);
  const keysToValidate =
    inventoryKeys.length > 0 ? inventoryKeys : (["STORES_HOME_HERO"] as const);
  for (const key of keysToValidate) {
    const inv = validateOwnerBannerInventory(key);
    if (!inv.ok) {
      const mapped =
        inv.error === "future_inventory" ? "future_inventory" : "invalid_inventory";
      return { ok: false, error: mapped, detail: `${inv.error}:${key}` };
    }
    const ratio = validateOwnerBannerCreativeAspect({
      inventoryKey: inv.key,
      sourceWidth: input.sourceWidth,
      sourceHeight: input.sourceHeight,
    });
    if (!ratio.ok) {
      return { ok: false, error: "invalid_inventory", detail: `${ratio.error}:${inv.key}` };
    }
  }

  let nextVersion = 1;
  const prevCreativeId = row.creative_id == null ? null : String(row.creative_id);
  if (prevCreativeId) {
    const { data: prev } = await sb
      .from("delivery_ad_creatives")
      .select("version")
      .eq("id", prevCreativeId)
      .maybeSingle();
    nextVersion = Number(prev?.version ?? 0) + 1;
  }

  const { data: created, error: cErr } = await sb
    .from("delivery_ad_creatives")
    .insert({
      product_kind: "banner",
      owner_id: row.owner_user_id,
      store_id: row.store_id,
      asset_path: assetPath,
      source_width: input.sourceWidth,
      source_height: input.sourceHeight,
      source_aspect_ratio: simplifyAspectRatio(input.sourceWidth, input.sourceHeight),
      headline: input.headline ?? null,
      subcopy: input.subcopy ?? null,
      review_status: "APPROVED",
      version: nextVersion,
      supersedes_creative_id: prevCreativeId,
      created_by: input.adminUserId,
    })
    .select("id, version")
    .single();
  if (cErr || !created) return { ok: false, error: "db_error", detail: dbErrorCode("load_failed", "[admin-delivery-ad-writer]", cErr) };

  const { error: uErr } = await sb
    .from(BANNER_AD_CAMPAIGN_TABLE)
    .update({
      creative_id: created.id,
      image_url: assetPath,
      updated_by_user_id: input.adminUserId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.campaignId)
    .eq("updated_at", input.expectedUpdatedAt);
  if (uErr) {
    // Failed campaign attach — keep prior creative pointer; new row is orphan supersede only.
    return { ok: false, error: "db_error", detail: dbErrorCode("save_failed", "[admin-delivery-ad-writer]", uErr) };
  }

  await sb.from(DELIVERY_AD_AUDIT_LOG_TABLE).insert({
    product_kind: "banner",
    campaign_id: input.campaignId,
    actor_type: "admin",
    actor_user_id: input.adminUserId,
    action: "creative_replaced",
    reason: input.reason?.trim() || null,
    before_json: {
      creative_id: prevCreativeId,
      image_url: row.image_url == null ? null : String(row.image_url),
    },
    after_json: {
      creative_id: created.id,
      version: created.version,
      image_url: assetPath,
    },
  });

  return { ok: true, creativeId: String(created.id), version: Number(created.version) };
}

/**
 * Admin final destination — single cta_href field (Owner request → Admin final).
 * D-09 (2026-11-07) — 만들기 경로와 같은 DS-6 검사(`validateDeliveryFirstPartyBannerDestination`)를 수정에도 쓴다.
 * 매장 id → slug 는 DB 에서 확인한다. 매장이 있으면 그 매장 3종만 · 사장님 유료(OWNER_PAID)는 매장 3종만 ·
 * 매장 없는 운영자 자체 배너는 이벤트·배달 안 화면만. 예전에는 「/ 로 시작」만 봐서 다른 매장·배달 밖 경로도 저장됐다.
 */
export async function adminUpdateBannerDestination(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    campaignId: string;
    expectedUpdatedAt: string;
    ctaType?: unknown;
    ctaHref?: string | null;
    reason?: string | null;
  }
): Promise<{ ok: true } | { ok: false; error: AdminDeliveryAdWriterError; detail?: string }> {
  const { data: row, error: loadErr } = await sb
    .from(BANNER_AD_CAMPAIGN_TABLE)
    .select("id, store_id, creative_id, cta_href, updated_at, campaign_source")
    .eq("id", input.campaignId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: "db_error", detail: dbErrorCode("load_failed", "[admin-delivery-ad-writer]", loadErr) };
  if (!row) return { ok: false, error: "campaign_not_found" };
  if (String(row.updated_at) !== input.expectedUpdatedAt) {
    return { ok: false, error: "stale_updated_at" };
  }

  const storeId = row.store_id == null ? null : String(row.store_id);
  const ownerPaid = String((row as { campaign_source?: unknown }).campaign_source ?? "OWNER_PAID") !== "DIBAY_FIRST_PARTY";
  let nextHref = String(input.ctaHref ?? "").trim();
  let resolvedCtaType: string | null = null;

  // 사장님 유료 배너는 매장 3종만 — 매장이 없으면 목적지를 정할 수 없다.
  if (ownerPaid && !storeId) {
    return { ok: false, error: "destination_not_ready", detail: "store_required" };
  }

  let storeSlug: string | null = null;
  if (storeId) {
    const { data: store, error: storeErr } = await sb
      .from("stores")
      .select("slug")
      .eq("id", storeId)
      .maybeSingle();
    if (storeErr) return { ok: false, error: "db_error", detail: dbErrorCode("load_failed", "[admin-delivery-ad-writer]", storeErr) };
    storeSlug = String((store as { slug?: string } | null)?.slug ?? "").trim() || null;
    if (!storeSlug) return { ok: false, error: "destination_not_ready", detail: "store_slug_missing" };
  }

  if (input.ctaType != null && String(input.ctaType).trim()) {
    if (!storeId || !storeSlug) return { ok: false, error: "destination_not_ready", detail: "store_required" };
    const cta = validateOwnerBannerCta({
      ctaType: input.ctaType,
      ctaTargetId: storeId,
    });
    if (!cta.ok) {
      return { ok: false, error: "destination_not_ready", detail: cta.error };
    }
    nextHref = resolveOwnerBannerCtaHref({ ctaType: cta.ctaType, storeSlug });
    resolvedCtaType = cta.ctaType;
  }

  const dest = validateDeliveryFirstPartyBannerDestination({ ctaHref: nextHref, storeSlug });
  if (!dest.ok) {
    return { ok: false, error: "invalid_destination", detail: dest.error };
  }
  nextHref = dest.href;

  if (!isDeliveryBannerDestinationReady(nextHref)) {
    return { ok: false, error: "destination_not_ready", detail: "invalid_cta_href" };
  }

  const beforeHref = row.cta_href == null ? null : String(row.cta_href);
  const { error: uErr } = await sb
    .from(BANNER_AD_CAMPAIGN_TABLE)
    .update({
      cta_href: nextHref,
      updated_by_user_id: input.adminUserId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.campaignId)
    .eq("updated_at", input.expectedUpdatedAt);
  if (uErr) return { ok: false, error: "db_error", detail: dbErrorCode("save_failed", "[admin-delivery-ad-writer]", uErr) };

  if (row.creative_id && resolvedCtaType) {
    await sb
      .from("delivery_ad_creatives")
      .update({
        cta_type: resolvedCtaType,
        cta_target_id: storeId,
        cta_label: OWNER_BANNER_CTA_TARGET_TO_LABEL_KEY[
          resolvedCtaType as keyof typeof OWNER_BANNER_CTA_TARGET_TO_LABEL_KEY
        ],
      })
      .eq("id", String(row.creative_id));
  }

  await sb.from(DELIVERY_AD_AUDIT_LOG_TABLE).insert({
    product_kind: "banner",
    campaign_id: input.campaignId,
    actor_type: "admin",
    actor_user_id: input.adminUserId,
    action: "destination_changed",
    reason: input.reason?.trim() || null,
    before_json: { cta_href: beforeHref },
    after_json: { cta_href: nextHref, cta_type: resolvedCtaType },
  });

  return { ok: true };
}

/** Remove final creative → pending placeholder (NOT READY / non-deliverable). */
export async function adminRemoveBannerCreative(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    campaignId: string;
    expectedUpdatedAt: string;
    reason?: string | null;
  }
): Promise<
  | { ok: true; creativeId: string; version: number }
  | { ok: false; error: AdminDeliveryAdWriterError; detail?: string }
> {
  const { data: row, error: loadErr } = await sb
    .from(BANNER_AD_CAMPAIGN_TABLE)
    .select("id, store_id, owner_user_id, creative_id, updated_at, image_url")
    .eq("id", input.campaignId)
    .maybeSingle();
  if (loadErr) return { ok: false, error: "db_error", detail: dbErrorCode("load_failed", "[admin-delivery-ad-writer]", loadErr) };
  if (!row) return { ok: false, error: "campaign_not_found" };
  if (String(row.updated_at) !== input.expectedUpdatedAt) {
    return { ok: false, error: "stale_updated_at" };
  }

  const {
    OWNER_BANNER_PENDING_SOURCE_WIDTH,
    OWNER_BANNER_PENDING_SOURCE_HEIGHT,
  } = await import("@/lib/stores/advertising/owner-delivery-ad-commercial-bind");

  let nextVersion = 1;
  const prevCreativeId = row.creative_id == null ? null : String(row.creative_id);
  if (prevCreativeId) {
    const { data: prev } = await sb
      .from("delivery_ad_creatives")
      .select("version")
      .eq("id", prevCreativeId)
      .maybeSingle();
    nextVersion = Number(prev?.version ?? 0) + 1;
  }

  const pendingAsset = OWNER_BANNER_ADMIN_PRODUCTION_PENDING_ASSET;
  const { data: created, error: cErr } = await sb
    .from("delivery_ad_creatives")
    .insert({
      product_kind: "banner",
      owner_id: row.owner_user_id,
      store_id: row.store_id,
      asset_path: pendingAsset,
      source_width: OWNER_BANNER_PENDING_SOURCE_WIDTH,
      source_height: OWNER_BANNER_PENDING_SOURCE_HEIGHT,
      source_aspect_ratio: simplifyAspectRatio(
        OWNER_BANNER_PENDING_SOURCE_WIDTH,
        OWNER_BANNER_PENDING_SOURCE_HEIGHT
      ),
      review_status: "PENDING",
      version: nextVersion,
      supersedes_creative_id: prevCreativeId,
      created_by: input.adminUserId,
    })
    .select("id, version")
    .single();
  if (cErr || !created) return { ok: false, error: "db_error", detail: dbErrorCode("load_failed", "[admin-delivery-ad-writer]", cErr) };

  const { error: uErr } = await sb
    .from(BANNER_AD_CAMPAIGN_TABLE)
    .update({
      creative_id: created.id,
      image_url: pendingAsset,
      updated_by_user_id: input.adminUserId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", input.campaignId)
    .eq("updated_at", input.expectedUpdatedAt);
  if (uErr) return { ok: false, error: "db_error", detail: dbErrorCode("save_failed", "[admin-delivery-ad-writer]", uErr) };

  await sb.from(DELIVERY_AD_AUDIT_LOG_TABLE).insert({
    product_kind: "banner",
    campaign_id: input.campaignId,
    actor_type: "admin",
    actor_user_id: input.adminUserId,
    action: "creative_removed",
    reason: input.reason?.trim() || null,
    before_json: {
      creative_id: prevCreativeId,
      image_url: row.image_url == null ? null : String(row.image_url),
    },
    after_json: {
      creative_id: created.id,
      version: created.version,
      image_url: pendingAsset,
    },
  });

  return { ok: true, creativeId: String(created.id), version: Number(created.version) };
}

/** Exported for tests — approve go-live resolution. */
export function adminApproveGoLiveForTests(startAtIso: string, nowMs?: number) {
  return resolveApprovedGoLiveStatus(startAtIso, nowMs);
}
