/**
 * 공용 관리자 처리 (원래 app/api/admin/point-charges/[id]/route.ts 본문 그대로 이동). 서버 전용.
 * 원래 라우트(권한 키 `point`)와 거래 Admin 라우트(O-2 활성 관리자 전원)가 같은 처리를 공유한다 — 데이터·규칙 SSOT 하나.
 */
import "server-only";
import type { SharedAdminHandlerGate } from "@/lib/admin/shared-handlers/shared-admin-handler-gate";
import { NextRequest, NextResponse } from "next/server";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { requireAdminMoneyAction } from "@/lib/admin/access/admin-money-actions";
import {
  isMissingPointsTable,
  normalizeChargeRequest,
} from "@/lib/points/admin-user-points-shared";
import { POINT_CHARGE_REQUEST_ADMIN_ROW_SELECT } from "@/lib/points/point-query-select";
import { adminActorLabel, loadAdminActorNames } from "@/lib/admin/load-admin-actor-names";
import {
  notifyUserPointChargeApproved,
  notifyUserPointChargeOnHold,
  notifyUserPointChargeRejected,
} from "@/lib/notifications/notify-user-points";
import { keepAliveAfterResponse } from "@/lib/push/keep-alive-after-response";
import { isPointChargeInAdminScope, parsePointChargeAdminScope, type PointChargeAdminScope } from "@/lib/points/point-charge-admin-scope";
import { POINT_CHARGE_ADMIN_ACTIONABLE } from "@/lib/admin/admin-ops-actionable-status";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";
import { dbErrorCode } from "@/lib/security/internal-error-code";


/** = 처리 대기 단일 정의 (재감사 v2 §3) */
const ACTIONABLE_STATUSES = POINT_CHARGE_ADMIN_ACTIONABLE;

interface PatchBody {
  action?: "approve" | "reject" | "hold";
  adminMemo?: string;
  /** 승인: 입금 확인 근거 (거래 시각·참조번호 등) — 필수 (C-05) */
  verificationNote?: string;
  /** 반려: 회원에게 전달되는 사유 — 필수 (C-22) */
  rejectReason?: string;
  /** 정보 공유 5단계 B — 범위판 처리 (쿼리 `?scope=` 와 같은 뜻) */
  scope?: string;
}

/**
 * 범위판 검사 — 범위가 없으면 null(통과). 범위가 있으면 신청의 서비스 구분(service_domain)을 읽어 다르면 403 `out_of_scope`.
 * 범위가 있을 때만 이 칸을 읽는다(공통 화면 조회 열은 그대로).
 */
async function denyOutOfScopeCharge(
  sb: SharedAdminHandlerGate["sb"],
  requestId: string,
  scope: PointChargeAdminScope | null
): Promise<NextResponse | null> {
  if (!scope) return null;
  const { data, error } = await sb
    .from("point_charge_requests")
    .select("id, service_domain")
    .eq("id", requestId)
    .maybeSingle();
  if (error) {
    if (isMissingPointsTable(error.message ?? "", "point_charge_requests")) {
      return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
    }
    return adminErrorResponse("load_failed", 500, error);
  }
  if (!data) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  if (!isPointChargeInAdminScope(scope, data as { service_domain?: string | null })) {
    return NextResponse.json({ ok: false, error: "out_of_scope" }, { status: 403 });
  }
  return null;
}

/** GET /api/admin/point-charges/[id] */
export async function handleAdminPointChargeGet(
  gate: SharedAdminHandlerGate,
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {

  const { id } = await params;
  const requestId = id?.trim();
  if (!requestId) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  const { sb } = gate;
  const { data: row, error } = await sb
    .from("point_charge_requests")
    .select(POINT_CHARGE_REQUEST_ADMIN_ROW_SELECT)
    .eq("id", requestId)
    .maybeSingle();

  if (error) {
    if (isMissingPointsTable(error.message ?? "", "point_charge_requests")) {
      return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
    }
    return adminErrorResponse("load_failed", 500, error);
  }
  if (!row) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  const rec = row as Record<string, unknown>;
  // 정보 공유 범위판(`?scope=community`) — 정보 공유 시트에서 시작한 충전만 (설계 D6)
  const scopeDenied = await denyOutOfScopeCharge(sb, requestId, parsePointChargeAdminScope(req.nextUrl?.searchParams.get("scope")));
  if (scopeDenied) return scopeDenied;
  const userId = String(rec.user_id ?? "");
  const { data: profile } = await sb.from("profiles").select("nickname").eq("id", userId).maybeSingle();
  const userNickname = String((profile as { nickname?: string } | null)?.nickname ?? "");

  const request = normalizeChargeRequest(rec, userId, userNickname);
  const names = await loadAdminActorNames(sb, [request.approvedBy, request.processedBy]);
  const approvedByName = adminActorLabel(names, request.approvedBy);
  const processedByName = adminActorLabel(names, request.processedBy);

  return NextResponse.json({
    ok: true,
    request: {
      ...request,
      ...(approvedByName ? { approvedByName } : {}),
      ...(processedByName ? { processedByName } : {}),
    },
  });
}

export async function handleAdminPointChargePatch(
  gate: SharedAdminHandlerGate,
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {

  const { id } = await params;
  const requestId = id?.trim();
  if (!requestId) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  let body: Partial<PatchBody>;
  try {
    body = (await req.json()) as Partial<PatchBody>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const { sb, actor } = gate;
  const now = new Date().toISOString();

  // 정보 공유 5단계 B (설계 D6): 범위판(`scope=community`)에서 온 처리는 정보 공유 시트에서 시작한 충전만 — 메모·승인·반려·보류 전부, 쓰기 전에 막는다.
  const scopeDenied = await denyOutOfScopeCharge(
    sb,
    requestId,
    parsePointChargeAdminScope(req.nextUrl?.searchParams.get("scope") ?? body.scope)
  );
  if (scopeDenied) return scopeDenied;

  // 재감사 v2 §4-1 결정 1: 승인(포인트 적립)·반려 = 돈 처리 → 재무 키 + 사유 2자 + 감사. 메모·보류는 위 point 범위 가드 그대로.
  // 사유 = 승인은 입금 확인 근거(verificationNote), 반려는 반려 사유(rejectReason) — 화면 확인창 값 그대로.
  const money =
    body.action === "approve" || body.action === "reject"
      ? await requireAdminMoneyAction(body.action === "approve" ? "pointChargeApprove" : "pointChargeReject", req, {
          reason: body.action === "approve" ? body.verificationNote : body.rejectReason,
        })
      : null;
  if (money && !money.ok) {
    // 사유 코드는 예전 화면 오류 문구(verification_required · reject_reason_required)를 그대로 쓴다
    if (money.response.status === 400) {
      return NextResponse.json(
        { ok: false, error: body.action === "approve" ? "verification_required" : "reject_reason_required" },
        { status: 400 }
      );
    }
    return money.response;
  }

  if (body.adminMemo !== undefined) {
    const { data: memoBefore } = await sb
      .from("point_charge_requests")
      .select("admin_memo")
      .eq("id", requestId)
      .maybeSingle();
    const nextMemo = String(body.adminMemo).slice(0, 2000);
    const { error: memoErr } = await sb
      .from("point_charge_requests")
      .update({ admin_memo: nextMemo, updated_at: now })
      .eq("id", requestId);
    if (memoErr) {
      if (isMissingPointsTable(memoErr.message ?? "", "point_charge_requests")) {
        return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
      }
      return adminErrorResponse(dbErrorCode("save_failed", "[admin point charge]", memoErr), 500);
    }
    await appendCommunityAdminAudit(sb, req, {
      actorId: actor.userId,
      targetType: "point_charge_request",
      targetId: requestId,
      action: "admin_memo_update",
      before: { admin_memo: (memoBefore as { admin_memo?: string | null } | null)?.admin_memo ?? null },
      after: { admin_memo: nextMemo },
    });
  }

  const verificationNote = String(body.verificationNote ?? "").trim();
  const rejectReason = String(body.rejectReason ?? "").trim();
  if (body.action === "approve" && verificationNote.length < 2) {
    return NextResponse.json({ ok: false, error: "verification_required" }, { status: 400 });
  }
  if (body.action === "reject" && rejectReason.length < 2) {
    return NextResponse.json({ ok: false, error: "reject_reason_required" }, { status: 400 });
  }

  const action = body.action;
  if (!action) {
    return NextResponse.json({ ok: true });
  }

  const { data: reqRow, error: fetchErr } = await sb
    .from("point_charge_requests")
    .select("id, user_id, point_amount, request_status")
    .eq("id", requestId)
    .maybeSingle();
  if (fetchErr) {
    if (isMissingPointsTable(fetchErr.message ?? "", "point_charge_requests")) {
      return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
    }
    return adminErrorResponse("load_failed", 500, fetchErr);
  }
  if (!reqRow) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  const row = reqRow as { user_id: string; point_amount: number; request_status: string };
  if (!ACTIONABLE_STATUSES.includes(row.request_status as (typeof ACTIONABLE_STATUSES)[number])) {
    return NextResponse.json({ ok: false, error: "not_found_or_already_processed" }, { status: 400 });
  }

  if (action === "approve") {
    // 입금 확인 근거·확인자를 같은 트랜잭션에서 기록한 뒤 기존 승인 RPC 실행 (M6).
    const { data, error } = await sb.rpc("approve_user_point_charge_request_verified", {
      p_request_id: requestId,
      p_admin_user_id: actor.userId,
      p_verification_note: verificationNote.slice(0, 500),
    });
    if (error) {
      if (/approve_user_point_charge_request/i.test(error.message ?? "")) {
        return NextResponse.json({ ok: false, error: "point_charge_rpc_missing" }, { status: 503 });
      }
      return adminErrorResponse(dbErrorCode("approve_failed", "[admin point charge]", error), 500);
    }

    const result = (data ?? {}) as Record<string, unknown>;
    if (result.ok === false) {
      const errCode = String(result.error ?? "approve_failed");
      if (errCode === "not_found") {
        return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
      }
      if (errCode === "verification_required") {
        return NextResponse.json({ ok: false, error: "verification_required" }, { status: 400 });
      }
      if (errCode === "already_processed") {
        return NextResponse.json({ ok: false, error: "not_found_or_already_processed" }, { status: 400 });
      }
      if (errCode === "user_not_found") {
        return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
      }
      if (errCode === "snapshot_invalid") {
        /* 신청 시점 요금제·금액 스냅샷 불일치 — 승인 차단 (UI: admin_api_err_snapshot_invalid) */
        return NextResponse.json(
          { ok: false, error: "snapshot_invalid", message_key: "admin_api_err_snapshot_invalid" },
          { status: 400 }
        );
      }
      return NextResponse.json({ ok: false, error: errCode }, { status: 400 });
    }

    const userId = String(result.user_id ?? row.user_id);
    const pointAmount = Math.max(0, Number(result.point_amount ?? row.point_amount) || 0);
    const nextBalance = Math.max(0, Number(result.balance_after) || 0);

    await money!.audit({
      targetType: "point_charge_request",
      targetId: requestId,
      action: "approve",
      before: { request_status: row.request_status },
      after: { balance: nextBalance, point_amount: pointAmount, verification_note: verificationNote.slice(0, 500) },
    });

    keepAliveAfterResponse(notifyUserPointChargeApproved(sb, {
      userId,
      pointAmount,
      balanceAfter: nextBalance,
      requestId,
    }).catch(() => {}));

    return NextResponse.json({ ok: true, balance: nextBalance, user_id: userId, point_amount: pointAmount });
  }

  const nextStatus = action === "reject" ? "rejected" : "on_hold";
  const { data: updatedRow, error: uErr } = await sb
    .from("point_charge_requests")
    .update({
      request_status: nextStatus,
      updated_at: now,
      processed_at: now,
      processed_by: actor.userId,
      ...(action === "reject" ? { reject_reason: rejectReason.slice(0, 500) } : {}),
    })
    .eq("id", requestId)
    .in("request_status", [...ACTIONABLE_STATUSES])
    .select("user_id")
    .maybeSingle();

  if (uErr) {
    if (isMissingPointsTable(uErr.message ?? "", "point_charge_requests")) {
      return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
    }
    return adminErrorResponse(dbErrorCode("save_failed", "[admin point charge]", uErr), 500);
  }
  if (!updatedRow) {
    return NextResponse.json({ ok: false, error: "not_found_or_already_processed" }, { status: 400 });
  }

  const userId = String((updatedRow as { user_id?: string }).user_id ?? "");

  if (money) {
    await money.audit({
      targetType: "point_charge_request",
      targetId: requestId,
      action: nextStatus,
      before: { request_status: row.request_status },
      after: { request_status: nextStatus },
    });
  } else {
    await appendCommunityAdminAudit(sb, req, {
      actorId: actor.userId,
      targetType: "point_charge_request",
      targetId: requestId,
      action: nextStatus,
      before: { request_status: row.request_status },
      after: { request_status: nextStatus },
    });
  }

  if (action === "reject" && userId) {
    keepAliveAfterResponse(notifyUserPointChargeRejected(sb, { userId, requestId, reason: rejectReason }).catch(() => {}));
  }
  if (action === "hold" && userId) {
    keepAliveAfterResponse(notifyUserPointChargeOnHold(sb, { userId, requestId }).catch(() => {}));
  }

  return NextResponse.json({
    ok: true,
    request_status: nextStatus,
    user_id: userId,
  });
}
