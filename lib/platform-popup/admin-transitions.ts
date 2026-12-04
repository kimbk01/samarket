/**
 * Platform Popup CUT 1 — Admin approval / lifecycle server writer.
 * Enforces: Owner cannot APPROVE/ACTIVE; payment cannot ACTIVE.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import {
  assertPlatformPopupActivationAllowed,
  canSetPlatformPopupApproval,
  canTransitionPlatformPopupStatus,
} from "@/lib/platform-popup/campaign-lifecycle";
import {
  loadSnapshotForApproval,
  validatePlatformPopupCampaignForApproval,
} from "@/lib/platform-popup/admin-campaign-writer";
import type {
  PlatformPopupActorRole,
  PlatformPopupApprovalStatus,
  PlatformPopupCampaignStatus,
} from "@/lib/platform-popup/types";
import { invalidatePlatformPopupCatalog } from "@/lib/platform-popup/load-popup-candidates";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export type PlatformPopupAdminTransitionInput = {
  campaignId: string;
  actorUserId: string;
  actorRole: PlatformPopupActorRole;
  nextStatus?: PlatformPopupCampaignStatus;
  nextApproval?: PlatformPopupApprovalStatus;
  /** 관리자 처리 사유 (R2) — 있으면 감사 `after_json.reason` 에 남긴다. */
  reason?: string | null;
};

export type PlatformPopupAdminTransitionResult =
  | { ok: true; status: PlatformPopupCampaignStatus; approvalStatus: PlatformPopupApprovalStatus }
  | { ok: false; error: string; httpStatus?: number };

type CampaignRow = {
  id: string;
  status: PlatformPopupCampaignStatus;
  approval_status: PlatformPopupApprovalStatus;
};

async function transitionPlatformPopupCampaignImpl(
  sb: SupabaseClient,
  input: PlatformPopupAdminTransitionInput
): Promise<PlatformPopupAdminTransitionResult> {
  const campaignId = input.campaignId.trim();
  if (!campaignId) return { ok: false, error: "missing_id", httpStatus: 400 };

  if (input.actorRole === "payment") {
    return { ok: false, error: "payment_cannot_activate", httpStatus: 403 };
  }

  const { data: row, error: fetchErr } = await sb
    .from("platform_popup_campaigns")
    .select("id, status, approval_status")
    .eq("id", campaignId)
    .maybeSingle();

  if (fetchErr) return { ok: false, error: dbErrorCode("load_failed", "[admin-transitions]", fetchErr), httpStatus: 500 };
  if (!row) return { ok: false, error: "not_found", httpStatus: 404 };

  const current = row as CampaignRow;
  const nextStatus = input.nextStatus ?? current.status;
  const nextApproval = input.nextApproval ?? current.approval_status;

  if (input.nextStatus && input.nextStatus !== current.status) {
    if (!canTransitionPlatformPopupStatus(current.status, input.nextStatus, input.actorRole)) {
      return { ok: false, error: "status_transition_forbidden", httpStatus: 403 };
    }
  }

  if (input.nextApproval && input.nextApproval !== current.approval_status) {
    if (!canSetPlatformPopupApproval(current.approval_status, input.nextApproval, input.actorRole)) {
      return { ok: false, error: "approval_transition_forbidden", httpStatus: 403 };
    }
  }

  const activation = assertPlatformPopupActivationAllowed({
    actor: input.actorRole,
    nextStatus,
    nextApproval,
  });
  if (!activation.ok) {
    return { ok: false, error: activation.error, httpStatus: 403 };
  }

  // Only admin may write approval=approved and approved_by.
  if (nextApproval === "approved" && input.actorRole !== "admin") {
    return { ok: false, error: "owner_cannot_approve", httpStatus: 403 };
  }

  // CUT 4 — approve / schedule / active require complete campaign authority.
  if (
    nextApproval === "approved" ||
    nextStatus === "approved" ||
    nextStatus === "scheduled" ||
    nextStatus === "active"
  ) {
    const snap = await loadSnapshotForApproval(sb, campaignId);
    if (!snap) return { ok: false, error: "not_found", httpStatus: 404 };
    const gate = validatePlatformPopupCampaignForApproval({
      ...snap,
      status: nextStatus,
      approvalStatus: nextApproval,
    });
    if (!gate.ok) {
      return {
        ok: false,
        error: `approval_validation_failed:${gate.errors.join(",")}`,
        httpStatus: 400,
      };
    }
  }

  const patch: Record<string, unknown> = {
    status: nextStatus,
    approval_status: nextApproval,
    updated_at: new Date().toISOString(),
  };

  if (nextApproval === "approved" && current.approval_status !== "approved") {
    patch.approved_by = input.actorUserId;
    patch.approved_at = new Date().toISOString();
  }

  if (nextApproval === "rejected") {
    patch.approved_by = null;
    patch.approved_at = null;
  }

  // V3-03 (O-9): compare-and-set — 위에서 읽은 status/approval_status 가 그대로일 때만 쓴다.
  // 다른 관리자·소유자 요청이 먼저 바꿨으면 0행 → stale_state (409), 덮어쓰지 않는다.
  const { data: updated, error: updErr } = await sb
    .from("platform_popup_campaigns")
    .update(patch)
    .eq("id", campaignId)
    .eq("status", current.status)
    .eq("approval_status", current.approval_status)
    .select("id, status, approval_status")
    .maybeSingle();

  if (updErr) return { ok: false, error: dbErrorCode("save_failed", "[admin-transitions]", updErr), httpStatus: 500 };
  if (!updated) return { ok: false, error: "stale_state", httpStatus: 409 };

  await appendAuditLog(sb, {
    actor_type: input.actorRole === "admin" ? "admin" : "user",
    actor_id: input.actorUserId,
    target_type: "platform_popup_campaign",
    target_id: campaignId,
    action: "platform_popup.transition",
    before_json: {
      status: current.status,
      approval_status: current.approval_status,
    },
    after_json: {
      status: updated.status,
      approval_status: updated.approval_status,
      actor_role: input.actorRole,
      ...(input.reason ? { reason: input.reason } : {}),
    },
  });

  return {
    ok: true,
    status: updated.status as PlatformPopupCampaignStatus,
    approvalStatus: updated.approval_status as PlatformPopupApprovalStatus,
  };
}

/** Convenience: Admin approve + optionally move to scheduled/active.
 * Chains legal edges only: → pending_review (if needed) → approved → scheduled|active.
 */
async function adminApprovePlatformPopupCampaignImpl(
  sb: SupabaseClient,
  input: {
    campaignId: string;
    adminUserId: string;
    activate?: boolean;
    schedule?: boolean;
    /** 관리자 처리 사유 (R2) — 단계별 전이 감사마다 남긴다. */
    reason?: string | null;
  }
): Promise<PlatformPopupAdminTransitionResult> {
  const { data: row, error } = await sb
    .from("platform_popup_campaigns")
    .select("id, status, approval_status")
    .eq("id", input.campaignId.trim())
    .maybeSingle();
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-transitions]", error), httpStatus: 500 };
  if (!row) return { ok: false, error: "not_found", httpStatus: 404 };

  let status = (row as CampaignRow).status;
  let approval = (row as CampaignRow).approval_status;

  if (status === "draft" || status === "rejected") {
    const toReview = await transitionPlatformPopupCampaignImpl(sb, {
      campaignId: input.campaignId,
      actorUserId: input.adminUserId,
      actorRole: "admin",
      nextStatus: "pending_review",
      nextApproval: "pending_review",
      reason: input.reason ?? null,
    });
    if (!toReview.ok) return toReview;
    status = toReview.status;
    approval = toReview.approvalStatus;
  }

  if (status === "pending_review" || approval !== "approved") {
    const toApproved = await transitionPlatformPopupCampaignImpl(sb, {
      campaignId: input.campaignId,
      actorUserId: input.adminUserId,
      actorRole: "admin",
      nextStatus: status === "pending_review" ? "approved" : undefined,
      nextApproval: "approved",
      reason: input.reason ?? null,
    });
    if (!toApproved.ok) return toApproved;
    status = toApproved.status;
    approval = toApproved.approvalStatus;
  }

  if (!input.activate && !input.schedule) {
    return { ok: true, status, approvalStatus: approval };
  }

  const nextStatus: PlatformPopupCampaignStatus = input.activate ? "active" : "scheduled";
  if (status === nextStatus) {
    return { ok: true, status, approvalStatus: approval };
  }

  return transitionPlatformPopupCampaignImpl(sb, {
    campaignId: input.campaignId,
    actorUserId: input.adminUserId,
    actorRole: "admin",
    nextStatus,
    nextApproval: "approved",
    reason: input.reason ?? null,
  });
}


/* 광고 감사 2026-12-01 후속 — 팝업 표를 바꾸는 경로: 끝나면 고객 조회용 공유 캐시를 비운다(성공·실패 모두 · 실패면 캐시만 새로 읽음) */

export async function transitionPlatformPopupCampaign(...args: Parameters<typeof transitionPlatformPopupCampaignImpl>): ReturnType<typeof transitionPlatformPopupCampaignImpl> {
  try {
    return await transitionPlatformPopupCampaignImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}

export async function adminApprovePlatformPopupCampaign(...args: Parameters<typeof adminApprovePlatformPopupCampaignImpl>): ReturnType<typeof adminApprovePlatformPopupCampaignImpl> {
  try {
    return await adminApprovePlatformPopupCampaignImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}
