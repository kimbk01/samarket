import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_MIN_LENGTH_SERVER } from "@/lib/admin-business/admin-store-decision-rules";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { executeAdminStoreProductOp } from "@/lib/admin-business/admin-store-product-op.server";
import { executeAdminStorePatchAction } from "@/lib/admin-business/execute-admin-store-patch-action.server";
import { isAdminStoreReportActionType } from "@/lib/admin-business/admin-store-moderation-list";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PatchBody = {
  status?: string;
  action_type?: string | null;
  action_memo?: string | null;
};

/**
 * 관리자: 신고 검토 완료(기각/조치) — L2 (사유 필수), 매장·배달 권한, 상태 조건부(open 만), 감사 기록.
 * DIPICK 어드민 감사 v2 매장-9: 「조치」(actioned) 는 조치 종류를 받아 실제 동작을 먼저 실행한 뒤 신고를 종결한다.
 *   - `block_product` = 신고 대상 상품 차단 (상품 조치 공용 쓰기 `executeAdminStoreProductOp` · 감사 store_product.block)
 *   - `suspend_store` = 매장 운영 중지 (매장 PATCH 공용 쓰기 `executeAdminStorePatchAction` suspend_store · 감사 store.suspend_store)
 *   동작이 실패하면 신고는 그대로 처리 대기(open)로 남는다.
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

  const { data: prev } = await sb
    .from("store_reports")
    .select("status, target_type, target_id, store_id")
    .eq("id", rid)
    .maybeSingle();
  if (!prev || prev.status !== "open") {
    return NextResponse.json({ ok: false, error: "not_open_or_missing" }, { status: 409 });
  }

  if (status === "actioned") {
    const auditExtra = { source: "store_report", report_id: rid };
    if (actionType === "block_product") {
      const productId = prev.target_type === "product" ? String(prev.target_id ?? "").trim() : "";
      if (!productId) {
        return NextResponse.json({ ok: false, error: "report_target_not_product" }, { status: 400 });
      }
      const done = await executeAdminStoreProductOp({
        sb,
        req,
        actorId: gate.actor.userId,
        productId,
        action: "block",
        memo: actionMemo,
        reason: actionMemo,
        auditExtra,
      });
      if (!done.ok) {
        return NextResponse.json({ ok: false, error: done.error }, { status: done.status });
      }
    } else {
      const storeId = String(prev.store_id ?? "").trim();
      if (!storeId) {
        return NextResponse.json({ ok: false, error: "store_not_found" }, { status: 404 });
      }
      const res = await executeAdminStorePatchAction({
        id: storeId,
        body: { action: "suspend_store", reason: actionMemo ?? "" },
        actorId: gate.actor.userId,
        requestMeta: getAuditRequestMeta(req),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        return NextResponse.json({ ok: false, error: j?.error ?? "store_action_failed" }, { status: res.status });
      }
    }
  }

  const { data: updated, error } = await sb
    .from("store_reports")
    .update({
      status,
      action_type: actionType,
      action_memo: actionMemo,
      reviewed_at: new Date().toISOString(),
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

  if (!updated) {
    return NextResponse.json({ ok: false, error: "not_open_or_missing" }, { status: 409 });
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
