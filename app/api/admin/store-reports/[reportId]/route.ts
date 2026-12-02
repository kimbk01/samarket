import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_MIN_LENGTH_SERVER } from "@/lib/admin-business/admin-store-decision-rules";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { executeAdminStoreProductOp } from "@/lib/admin-business/admin-store-product-op.server";
import { executeAdminStorePatchAction } from "@/lib/admin-business/execute-admin-store-patch-action.server";
import {
  adminStoreReportActionAllowed,
  isAdminStoreReportActionType,
  type AdminStoreReportActionType,
} from "@/lib/admin-business/admin-store-moderation-list";
import { setAdminStoreReviewStatus } from "@/lib/admin-business/admin-store-review-status.server";
import type { SupabaseClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PatchBody = {
  status?: string;
  action_type?: string | null;
  action_memo?: string | null;
};

/**
 * 관리자: 신고 검토 완료(기각/조치) — L2 (사유 필수), 매장·배달 권한, 상태 조건부(open 만), 감사 기록.
 * DIPICK 어드민 감사 v2 매장-9 · 최종 감사 T-10/E-9: 「조치」(actioned) 는 대상에 맞는 조치만 받는다.
 *   - `block_product` = 상품 신고 → 상품 차단 (상품 조치 공용 쓰기 `executeAdminStoreProductOp` · 감사 store_product.block)
 *   - `suspend_store` = 매장 신고 → 매장 운영 중지 (매장 PATCH 공용 쓰기 `executeAdminStorePatchAction` · 감사 store.suspend_store)
 *   - `hide_review` = 리뷰 신고 → 리뷰 숨김 (리뷰 화면과 같은 `setAdminStoreReviewStatus` · 감사 store_review.status)
 *   신고를 먼저 잡고 조치 → 조치 실패 시 신고를 open 으로 되돌림. 되돌리기도 실패하면 `action_failed_report_closed`.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ reportId: string }> }
) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const { reportId } = await context.params;
  const rid = typeof reportId === "string" ? reportId.trim() : "";
  if (!rid) {
    return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  }

  let body: PatchBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const status = String(body.status ?? "").trim();
  if (status !== "dismissed" && status !== "actioned") {
    return NextResponse.json({ ok: false, error: "invalid_status" }, { status: 400 });
  }

  const actionType =
    body.action_type != null && String(body.action_type).trim()
      ? String(body.action_type).trim().slice(0, 120)
      : null;
  const actionMemo =
    body.action_memo != null && String(body.action_memo).trim()
      ? String(body.action_memo).trim().slice(0, 2000)
      : null;

  if ((actionMemo ?? "").length < ADMIN_REASON_MIN_LENGTH_SERVER) {
    return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  if (status === "actioned" && !isAdminStoreReportActionType(actionType)) {
    return NextResponse.json({ ok: false, error: "invalid_action_type" }, { status: 400 });
  }

  const { data: prev, error: prevErr } = await sb
    .from("store_reports")
    .select("status, target_type, target_id, store_id")
    .eq("id", rid)
    .maybeSingle();
  if (prevErr) {
    console.error("[PATCH admin/store-reports] load", prevErr.message);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
  if (!prev || prev.status !== "open") {
    return NextResponse.json({ ok: false, error: "not_open_or_missing" }, { status: 409 });
  }

  // T-10: 대상과 맞지 않는 조치는 막는다 (리뷰 신고로 매장 전체를 정지하지 않게).
  if (status === "actioned" && !adminStoreReportActionAllowed(actionType as AdminStoreReportActionType, prev.target_type)) {
    return NextResponse.json({ ok: false, error: "report_action_target_mismatch" }, { status: 400 });
  }

  /*
   * E-9 순서: 신고를 먼저 「처리됨」 으로 잡고(open 조건부 = 두 관리자 동시 처리 막음) → 조치 실행 → 조치가 실패하면
   * 신고를 open 으로 되돌린다. 예전(조치 먼저 → 신고 갱신)은 신고 갱신이 실패하면 매장은 정지됐는데 화면은 「실패」,
   * 다른 관리자가 같은 신고로 한 번 더 조치할 수 있었다. 되돌리기까지 실패하면 그 사실을 그대로 알린다.
   */
  const reviewedAt = new Date().toISOString();
  const { data: claimed, error } = await sb
    .from("store_reports")
    .update({
      status,
      action_type: actionType,
      action_memo: actionMemo,
      reviewed_at: reviewedAt,
    })
    .eq("id", rid)
    .eq("status", "open")
    .select("id")
    .maybeSingle();

  if (error) {
    if (error.message?.includes("store_reports") && error.message.includes("does not exist")) {
      return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
    }
    console.error("[PATCH admin/store-reports]", error);
    return NextResponse.json({ ok: false, error: "update_failed" }, { status: 500 });
  }
  if (!claimed) {
    return NextResponse.json({ ok: false, error: "not_open_or_missing" }, { status: 409 });
  }

  if (status === "actioned") {
    const action = await runReportAction({
      sb,
      req,
      actorId: gate.actor.userId,
      reportId: rid,
      actionType: actionType as AdminStoreReportActionType,
      target: prev,
      memo: actionMemo,
    });
    if (!action.ok) {
      const { data: reverted, error: revertErr } = await sb
        .from("store_reports")
        .update({ status: "open", action_type: null, action_memo: null, reviewed_at: null })
        .eq("id", rid)
        .eq("status", status)
        .eq("reviewed_at", reviewedAt)
        .select("id")
        .maybeSingle();
      if (revertErr || !reverted) {
        console.error("[PATCH admin/store-reports] revert after action failure", revertErr?.message ?? "no_row");
        return NextResponse.json(
          { ok: false, error: "action_failed_report_closed", action_error: action.error },
          { status: 500 }
        );
      }
      return NextResponse.json({ ok: false, error: action.error }, { status: action.status });
    }
  }

  await appendAdminRouteAudit(sb, req, {
    actorId: gate.actor.userId,
    targetType: "store_report",
    targetId: rid,
    action: "store_report.resolve",
    before: {
      status: prev.status,
      target_type: prev.target_type,
      target_id: prev.target_id,
    },
    after: { status, action_type: actionType, action_memo: actionMemo },
  });

  return NextResponse.json({ ok: true, status });
}

type ReportActionResult = { ok: true } | { ok: false; status: number; error: string };

async function runReportAction(input: {
  sb: SupabaseClient;
  req: NextRequest;
  actorId: string;
  reportId: string;
  actionType: AdminStoreReportActionType;
  target: { target_type?: unknown; target_id?: unknown; store_id?: unknown };
  memo: string | null;
}): Promise<ReportActionResult> {
  const { sb, req, actorId, memo } = input;
  const auditExtra = { source: "store_report", report_id: input.reportId };
  const targetId = String(input.target.target_id ?? "").trim();
  if (input.actionType === "block_product") {
    if (!targetId) return { ok: false, status: 400, error: "report_target_not_product" };
    const done = await executeAdminStoreProductOp({
      sb,
      req,
      actorId,
      productId: targetId,
      action: "block",
      memo,
      reason: memo,
      auditExtra,
    });
    return done.ok ? { ok: true } : { ok: false, status: done.status, error: done.error };
  }
  if (input.actionType === "hide_review") {
    if (!targetId) return { ok: false, status: 400, error: "report_target_not_review" };
    const done = await setAdminStoreReviewStatus({
      sb,
      req,
      actorId,
      reviewId: targetId,
      status: "hidden",
      reason: memo,
      auditExtra,
    });
    // 독립 재감사: 리뷰 화면에서 이미 숨긴 리뷰면 조치는 이미 된 것 — 신고를 처리됨으로 닫는다.
    if (!done.ok && done.error === "status_changed") {
      const { data: cur } = await sb.from("store_reviews").select("status").eq("id", targetId).maybeSingle();
      if (String((cur as { status?: unknown } | null)?.status ?? "") === "hidden") return { ok: true };
    }
    return done.ok ? { ok: true } : { ok: false, status: done.status, error: done.error };
  }
  const storeId = String(input.target.store_id ?? "").trim();
  if (!storeId) return { ok: false, status: 404, error: "store_not_found" };
  const res = await executeAdminStorePatchAction({
    id: storeId,
    body: { action: "suspend_store", reason: memo ?? "" },
    actorId,
    requestMeta: getAuditRequestMeta(req),
  });
  if (res.ok) return { ok: true };
  const j = (await res.json().catch(() => null)) as { error?: string } | null;
  return { ok: false, status: res.status, error: j?.error ?? "store_action_failed" };
}
