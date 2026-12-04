/**
 * CUT 5 — Admin approve Owner request → platform_popup_campaign (idempotent).
 * One request → max one campaign. payment alone never activates.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import {
  adminApprovePlatformPopupCampaign,
  transitionPlatformPopupCampaign,
} from "@/lib/platform-popup/admin-transitions";
import type { PlatformPopupAdminCampaignSnapshot } from "@/lib/platform-popup/admin-campaign-authority";
import {
  loadSnapshotForApproval,
  replacePlatformPopupReadyCreative,
  validatePlatformPopupCampaignForApproval,
} from "@/lib/platform-popup/admin-campaign-writer";
import {
  canAdminTransitionPlatformPopupRequest,
  nextStatusForAdminAction,
} from "@/lib/platform-popup/owner-request-lifecycle";
import {
  loadPlatformPopupOwnerRequest,
  PLATFORM_POPUP_OWNER_REQUEST_TABLE,
} from "@/lib/platform-popup/owner-request-loader";
import type {
  PlatformPopupOwnerRequestAdminAction,
  PlatformPopupOwnerRequestRow,
} from "@/lib/platform-popup/owner-request-types";
import { PLATFORM_POPUP_DEFAULT_TIMEZONE } from "@/lib/platform-popup/types";
import { OWNER_PLATFORM_POPUP_NEW_SALES_ENABLED } from "@/lib/platform-popup/owner-popup-new-sales-gate";
import { invalidatePlatformPopupCatalog } from "@/lib/platform-popup/load-popup-candidates";
import { dbErrorCode } from "@/lib/security/internal-error-code";

/** V3-03 — 거절 = 비즈캐시 환불 + 상태 rejected 단일 트랜잭션. */
export const ADMIN_REJECT_POPUP_OWNER_REQUEST_RPC =
  "admin_reject_platform_popup_owner_request" as const;

function isMissingRpcError(err: { code?: string | null; message?: string | null }): boolean {
  return (
    err.code === "PGRST202" ||
    err.code === "42883" ||
    /could not find the function/i.test(String(err.message ?? ""))
  );
}

export type AdminPlatformPopupRequestActionResult =
  | {
      ok: true;
      row: PlatformPopupOwnerRequestRow;
      campaignId?: string;
      idempotent?: boolean;
    }
  | { ok: false; error: string; httpStatus?: number; detail?: string };

async function createCampaignFromOwnerRequest(
  sb: SupabaseClient,
  input: {
    request: PlatformPopupOwnerRequestRow;
    adminUserId: string;
  }
): Promise<{ ok: true; campaignId: string } | { ok: false; error: string; httpStatus?: number }> {
  const req = input.request;
  const name = `Owner popup · ${req.storeId.slice(0, 8)}`;
  const surfaces =
    req.requestedSurfaces.length > 0 ? req.requestedSurfaces : (["GLOBAL"] as const);

  const { data, error } = await sb
    .from("platform_popup_campaigns")
    .insert({
      name,
      status: "pending_review",
      approval_status: "pending_review",
      owner_request_id: req.id,
      owner_store_id: req.storeId,
      priority: 0,
      start_at: req.requestedStartAt,
      end_at: req.requestedEndAt,
      timezone: req.timezone || PLATFORM_POPUP_DEFAULT_TIMEZONE,
      suppression_mode: req.suppressionMode,
      suppression_duration_seconds: req.suppressionDurationSeconds,
      cta_type: req.ctaType,
      cta_target: req.ctaTarget,
      external_url: req.externalUrl,
      created_by: input.adminUserId,
    })
    .select("id")
    .maybeSingle();

  if (error) {
    // Unique one-campaign-per-request: race → load existing.
    if (/unique|duplicate|one_per_owner_request/i.test(error.message)) {
      const { data: existing } = await sb
        .from("platform_popup_campaigns")
        .select("id")
        .eq("owner_request_id", req.id)
        .maybeSingle();
      if (existing?.id) return { ok: true, campaignId: String(existing.id) };
    }
    return { ok: false, error: dbErrorCode("load_failed", "[owner-request-approve]", error), httpStatus: 500 };
  }
  if (!data?.id) return { ok: false, error: "campaign_create_failed", httpStatus: 500 };

  const campaignId = String(data.id);

  const { error: sErr } = await sb.from("platform_popup_campaign_surfaces").insert(
    surfaces.map((surface) => ({ campaign_id: campaignId, surface }))
  );
  if (sErr) return { ok: false, error: dbErrorCode("save_failed", "[owner-request-approve]", sErr), httpStatus: 500 };

  if (req.creativeAssetPath || req.creativeAssetUrl) {
    const creative = await replacePlatformPopupReadyCreative(sb, {
      campaignId,
      adminUserId: input.adminUserId,
      assetPath: req.creativeAssetPath || `owner-requests/${req.id}/creative`,
      assetUrl: req.creativeAssetUrl || "",
      altText: req.creativeAltText,
    });
    if (!creative.ok) {
      return { ok: false, error: creative.error, httpStatus: creative.httpStatus };
    }
  }

  return { ok: true, campaignId };
}

/** PU-39: 생성 전 검증용 스냅샷 — `createCampaignFromOwnerRequest` 가 넣을 값과 같은 규칙으로 만든다 */
function ownerRequestApprovalSnapshot(
  req: PlatformPopupOwnerRequestRow,
  status: "active" | "scheduled" | "approved"
): PlatformPopupAdminCampaignSnapshot {
  const hasAsset = Boolean(req.creativeAssetPath || req.creativeAssetUrl);
  return {
    name: `Owner popup · ${req.storeId.slice(0, 8)}`,
    status,
    approvalStatus: "approved",
    priority: 0,
    startAt: req.requestedStartAt,
    endAt: req.requestedEndAt,
    timezone: req.timezone || PLATFORM_POPUP_DEFAULT_TIMEZONE,
    suppressionMode: req.suppressionMode as PlatformPopupAdminCampaignSnapshot["suppressionMode"],
    suppressionDurationSeconds: req.suppressionDurationSeconds,
    ctaType: req.ctaType as PlatformPopupAdminCampaignSnapshot["ctaType"],
    ctaTarget: String(req.ctaTarget ?? ""),
    externalUrl: req.externalUrl,
    surfaces: (req.requestedSurfaces.length > 0
      ? req.requestedSurfaces
      : ["GLOBAL"]) as PlatformPopupAdminCampaignSnapshot["surfaces"],
    presentationType: null,
    // 사장님 소재는 카드(36:25)로 복사된다(`replacePlatformPopupReadyCreative` 기본값)
    creative: hasAsset
      ? {
          id: "owner-request-creative",
          status: "ready",
          aspectW: 36,
          aspectH: 25,
          creativeMode: "card",
          assetPath: req.creativeAssetPath || `owner-requests/${req.id}/creative`,
          assetUrl: req.creativeAssetUrl || "",
        }
      : null,
  };
}

/**
 * Admin approve: convert request → campaign idempotently (one request max one campaign).
 * Double approve returns same campaignId. Optionally schedule/activate after approval.
 */
async function adminApprovePlatformPopupOwnerRequestImpl(
  sb: SupabaseClient,
  input: {
    requestId: string;
    adminUserId: string;
    activate?: boolean;
    schedule?: boolean;
    /** 관리자 처리 사유 (R2) — 승인 감사 `after_json.reason` 에 남긴다. */
    reason?: string | null;
  }
): Promise<AdminPlatformPopupRequestActionResult> {
  const request = await loadPlatformPopupOwnerRequest(sb, input.requestId);
  if (!request) return { ok: false, error: "not_found", httpStatus: 404 };

  // Idempotent: already linked.
  if (request.adminCampaignId) {
    if (request.requestStatus !== "approved") {
      await sb
        .from(PLATFORM_POPUP_OWNER_REQUEST_TABLE)
        .update({
          request_status: "approved",
          reviewed_at: request.reviewedAt ?? new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", request.id);
    }
    // Optionally push schedule/active on existing campaign (admin only).
    if (input.activate || input.schedule) {
      await adminApprovePlatformPopupCampaign(sb, {
        campaignId: request.adminCampaignId,
        adminUserId: input.adminUserId,
        activate: input.activate,
        schedule: input.schedule,
        reason: input.reason ?? null,
      });
    }
    const refreshed = await loadPlatformPopupOwnerRequest(sb, request.id);
    return {
      ok: true,
      row: refreshed ?? request,
      campaignId: request.adminCampaignId,
      idempotent: true,
    };
  }

  if (!canAdminTransitionPlatformPopupRequest(request.requestStatus, "approved")) {
    return { ok: false, error: "illegal_transition", httpStatus: 409 };
  }

  if (request.paymentStatus !== "funded") {
    return { ok: false, error: "payment_not_funded", httpStatus: 400 };
  }

  /**
   * PU-39 (Owner 「설계안대로」 2026-11-04 · 판매 꺼짐이라 코드 순서만): 승인 검증을 **캠페인 생성 앞**에서 한다 —
   * 예전에는 캠페인·노출 위치·소재를 먼저 만든 뒤 검증이 실패하면 고아 캠페인이 남았다. 생성 뒤 스냅샷 검증은 방어로 남긴다.
   * 생성·상태 변경을 한 트랜잭션(DB 함수)으로 묶는 것은 판매를 켤 때 따로(설계안 PU-39).
   */
  const preGate = validatePlatformPopupCampaignForApproval(
    ownerRequestApprovalSnapshot(request, input.activate ? "active" : input.schedule ? "scheduled" : "approved")
  );
  if (!preGate.ok) {
    return {
      ok: false,
      error: `approval_validation_failed:${preGate.errors.join(",")}`,
      httpStatus: 400,
    };
  }

  const created = await createCampaignFromOwnerRequest(sb, {
    request,
    adminUserId: input.adminUserId,
  });
  if (!created.ok) {
    return { ok: false, error: created.error, httpStatus: created.httpStatus };
  }

  const snap = await loadSnapshotForApproval(sb, created.campaignId);
  if (!snap) return { ok: false, error: "campaign_snapshot_missing", httpStatus: 500 };
  const gate = validatePlatformPopupCampaignForApproval({
    ...snap,
    status: input.activate ? "active" : input.schedule ? "scheduled" : "approved",
    approvalStatus: "approved",
  });
  if (!gate.ok) {
    return {
      ok: false,
      error: `approval_validation_failed:${gate.errors.join(",")}`,
      httpStatus: 400,
    };
  }

  const transitioned = await adminApprovePlatformPopupCampaign(sb, {
    campaignId: created.campaignId,
    adminUserId: input.adminUserId,
    activate: input.activate === true,
    schedule: input.schedule === true && input.activate !== true,
    reason: input.reason ?? null,
  });
  if (!transitioned.ok) {
    return {
      ok: false,
      error: transitioned.error,
      httpStatus: transitioned.httpStatus,
    };
  }

  const now = new Date().toISOString();
  const { error: linkErr } = await sb
    .from(PLATFORM_POPUP_OWNER_REQUEST_TABLE)
    .update({
      request_status: "approved",
      admin_campaign_id: created.campaignId,
      reviewed_at: now,
      revision_reason: null,
      rejection_reason: null,
      updated_at: now,
    })
    .eq("id", request.id)
    .is("admin_campaign_id", null);

  if (linkErr) {
    // Race: another approve linked first — return that campaign.
    const again = await loadPlatformPopupOwnerRequest(sb, request.id);
    if (again?.adminCampaignId) {
      return {
        ok: true,
        row: again,
        campaignId: again.adminCampaignId,
        idempotent: true,
      };
    }
    return { ok: false, error: dbErrorCode("save_failed", "[owner-request-approve]", linkErr), httpStatus: 500 };
  }

  const refreshed = await loadPlatformPopupOwnerRequest(sb, request.id);
  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: input.adminUserId,
    target_type: "platform_popup_owner_request",
    target_id: request.id,
    action: "platform_popup_owner_request.approve",
    before_json: { request_status: request.requestStatus },
    after_json: {
      request_status: "approved",
      campaign_id: created.campaignId,
      campaign_status: transitioned.status,
      reason: input.reason ?? null,
    },
  });

  return {
    ok: true,
    row: refreshed ?? { ...request, requestStatus: "approved", adminCampaignId: created.campaignId },
    campaignId: created.campaignId,
    idempotent: false,
  };
}

async function adminActOnPlatformPopupOwnerRequestImpl(
  sb: SupabaseClient,
  input: {
    requestId: string;
    adminUserId: string;
    action: PlatformPopupOwnerRequestAdminAction;
    reason?: string | null;
    activate?: boolean;
    schedule?: boolean;
  }
): Promise<AdminPlatformPopupRequestActionResult> {
  if (input.action === "approve") {
    return adminApprovePlatformPopupOwnerRequestImpl(sb, {
      requestId: input.requestId,
      adminUserId: input.adminUserId,
      activate: input.activate,
      schedule: input.schedule,
      reason: input.reason ?? null,
    });
  }

  const request = await loadPlatformPopupOwnerRequest(sb, input.requestId);
  if (!request) return { ok: false, error: "not_found", httpStatus: 404 };

  const nextStatus = nextStatusForAdminAction(input.action);
  if (!canAdminTransitionPlatformPopupRequest(request.requestStatus, nextStatus)) {
    return { ok: false, error: "illegal_transition", httpStatus: 409 };
  }

  if (input.action === "reject") {
    // V3-03 (O-9): 환불 + 상태 rejected 를 DB 함수 한 트랜잭션으로 (행 잠금 + 상태 전제).
    const atomic = await sb.rpc(ADMIN_REJECT_POPUP_OWNER_REQUEST_RPC, {
      p_request_id: request.id,
      p_reason: input.reason?.trim() || null,
      p_actor: input.adminUserId,
    });
    // 2단계 폴백 없음 — 함수가 없는 DB 에서는 반려하지 않는다 (환불·상태가 갈라지는 것 방지).
    if (atomic.error) {
      return {
        ok: false,
        error: isMissingRpcError(atomic.error) ? `${ADMIN_REJECT_POPUP_OWNER_REQUEST_RPC}_missing` : dbErrorCode("save_failed", "[owner-request-approve]", atomic.error),
        httpStatus: isMissingRpcError(atomic.error) ? 503 : 500,
      };
    }
    const out = (atomic.data ?? {}) as {
      ok?: boolean;
      error?: string;
      detail?: string | null;
      payment_status?: string;
    };
    if (!out.ok) {
      const error = String(out.error ?? "reject_failed");
      return {
        ok: false,
        error,
        detail: out.detail ?? undefined,
        httpStatus:
          error === "not_found"
            ? 404
            : error === "illegal_transition"
              ? 409
              : error.startsWith("refund_failed:")
                ? 400
                : 500,
      };
    }

    // If a campaign was somehow linked, reject it too (should be rare pre-approve).
    if (request.adminCampaignId) {
      await transitionPlatformPopupCampaign(sb, {
        campaignId: request.adminCampaignId,
        actorUserId: input.adminUserId,
        actorRole: "admin",
        nextStatus: "rejected",
        nextApproval: "rejected",
      });
    }

    const refreshed = await loadPlatformPopupOwnerRequest(sb, request.id);
    await appendAuditLog(sb, {
      actor_type: "admin",
      actor_id: input.adminUserId,
      target_type: "platform_popup_owner_request",
      target_id: request.id,
      action: "platform_popup_owner_request.reject",
      before_json: { request_status: request.requestStatus, payment_status: request.paymentStatus },
      after_json: {
        request_status: "rejected",
        payment_status: out.payment_status ?? request.paymentStatus,
        reason: input.reason ?? null,
      },
    });
    return { ok: true, row: refreshed ?? request };
  }

  if (input.action === "revision_required") {
    /**
     * 광고 감사 PP-02 (2026-11-26): 신규 판매가 꺼져 있으면 사장님이 다시 제출할 수 없다(제출 API 403) —
     * 「수정 요청」을 보내면 결제된 캐시가 묶인 채 신청이 영원히 「수정 요청」으로 남는다. 판매 꺼짐 동안에는 반려(환불)만.
     */
    if (!OWNER_PLATFORM_POPUP_NEW_SALES_ENABLED) {
      return { ok: false, error: "owner_popup_sales_closed", httpStatus: 409 };
    }
    // No refund — owner keeps funding and edits then resubmits.
    const now = new Date().toISOString();
    const { error } = await sb
      .from(PLATFORM_POPUP_OWNER_REQUEST_TABLE)
      .update({
        request_status: "revision_required",
        revision_reason: input.reason?.trim() || null,
        submit_idempotency_key: null,
        reviewed_at: now,
        updated_at: now,
      })
      .eq("id", request.id);
    if (error) return { ok: false, error: dbErrorCode("save_failed", "[owner-request-approve]", error), httpStatus: 500 };

    const refreshed = await loadPlatformPopupOwnerRequest(sb, request.id);
    await appendAuditLog(sb, {
      actor_type: "admin",
      actor_id: input.adminUserId,
      target_type: "platform_popup_owner_request",
      target_id: request.id,
      action: "platform_popup_owner_request.revision_required",
      before_json: { request_status: request.requestStatus },
      after_json: {
        request_status: "revision_required",
        reason: input.reason ?? null,
        payment_status: request.paymentStatus,
        refunded: false,
      },
    });
    return { ok: true, row: refreshed ?? request };
  }

  // start_review
  const now = new Date().toISOString();
  const { error } = await sb
    .from(PLATFORM_POPUP_OWNER_REQUEST_TABLE)
    .update({
      request_status: "under_review",
      reviewed_at: now,
      updated_at: now,
    })
    .eq("id", request.id);
  if (error) return { ok: false, error: dbErrorCode("save_failed", "[owner-request-approve]", error), httpStatus: 500 };

  const refreshed = await loadPlatformPopupOwnerRequest(sb, request.id);
  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: input.adminUserId,
    target_type: "platform_popup_owner_request",
    target_id: request.id,
    action: "platform_popup_owner_request.start_review",
    before_json: { request_status: request.requestStatus },
    after_json: { request_status: "under_review" },
  });
  return { ok: true, row: refreshed ?? request };
}


/* 광고 감사 2026-12-01 후속 — 팝업 표를 바꾸는 경로: 끝나면 고객 조회용 공유 캐시를 비운다(성공·실패 모두 · 실패면 캐시만 새로 읽음) */

export async function adminApprovePlatformPopupOwnerRequest(...args: Parameters<typeof adminApprovePlatformPopupOwnerRequestImpl>): ReturnType<typeof adminApprovePlatformPopupOwnerRequestImpl> {
  try {
    return await adminApprovePlatformPopupOwnerRequestImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}

export async function adminActOnPlatformPopupOwnerRequest(...args: Parameters<typeof adminActOnPlatformPopupOwnerRequestImpl>): ReturnType<typeof adminActOnPlatformPopupOwnerRequestImpl> {
  try {
    return await adminActOnPlatformPopupOwnerRequestImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}
