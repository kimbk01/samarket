/**
 * POST /api/admin/trust-score — manual_adjustment trust event (ops provenance).
 * Absolute profiles.trust_score overwrite is FORBIDDEN.
 * Body: { targetUserId, delta: number, reason: string }
 * Optional newScore is rejected.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermissionForApiUser } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { getTradeServiceClient } from "@/lib/trade/service-supabase";
import { recordTrustEvent, recomputeMemberTrustSnapshot } from "@/lib/trust/trust-event-ledger";
import { buildManualAdjustmentIdempotencyKey } from "@/lib/trust/manner-battery-policy-v1";
import { randomUUID } from "node:crypto";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  /** 어드민 감사 2단계 PM5 — 신뢰 점수 변경 = 회원 권한 (2026-12-03) */
  const permGate = await requireAdminPermissionForApiUser(admin, "users");
  if (!permGate.ok) return permGate.response;
  const adminUserId = admin.userId;

  let body: {
    targetUserId?: string;
    newScore?: number;
    delta?: number;
    reason?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_json_required") }, { status: 400 });
  }

  const targetUserId = typeof body.targetUserId === "string" ? body.targetUserId.trim() : "";
  if (!targetUserId) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_trust_target_required") }, { status: 400 });
  }

  if (body.newScore != null) {
    return NextResponse.json(
      {
        ok: false,
        error: "absolute newScore overwrite is forbidden — use delta with reason (manual_adjustment)",
      },
      { status: 400 }
    );
  }

  if (body.delta == null || !Number.isFinite(Number(body.delta))) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_trust_delta_required") }, { status: 400 });
  }
  const adjustment = Math.round(Number(body.delta) * 100) / 100;
  if (adjustment === 0) {
    return NextResponse.json({ ok: true, message: await adminServerText("admin_api_trust_no_change"), appliedDelta: 0 });
  }

  /** R2 — 신뢰 점수 조정 = 제재(L2): 화면 확인창과 같은 최소 길이 사유를 받아 감사 `after.reason` 에 남긴다. */
  const reason = parseAdminReason(body.reason);
  if (!reason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }

  const sb = getTradeServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_service_role_required") }, { status: 500 });
  }

  const sbAny = sb as import("@supabase/supabase-js").SupabaseClient<any>;
  const adjustmentId = randomUUID();

  const result = await recordTrustEvent(sbAny, {
    memberId: targetUserId,
    domain: "platform",
    eventType: "manual_adjustment",
    sourceType: "admin_manual_adjustment",
    sourceId: adjustmentId,
    idempotencyKey: buildManualAdjustmentIdempotencyKey(adjustmentId, targetUserId),
    direction: "ops",
    severity: "none",
    metadata: {
      adjustment,
      reason,
      operator_id: adminUserId,
      adjustment_id: adjustmentId,
    },
  });

  if (!result.ok) {
    return adminErrorResponse(result.error, 500);
  }

  const calc = await recomputeMemberTrustSnapshot(sbAny, targetUserId);
  await appendAdminRouteAudit(sbAny, req, {
    actorId: adminUserId,
    targetType: "member_trust",
    targetId: targetUserId,
    action: "member_trust.manual_adjustment",
    after: {
      adjustment,
      reason,
      adjustmentId,
      trustScore: calc.manner_battery_percent,
      policyVersion: calc.policy_version,
    },
  });
  return NextResponse.json({
    ok: true,
    appliedDelta: adjustment,
    trustScore: calc.manner_battery_percent,
    policyVersion: calc.policy_version,
    adjustmentId,
  });
}
