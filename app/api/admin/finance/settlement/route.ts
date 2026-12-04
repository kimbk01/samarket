import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import {
  SETTLEMENT_ACTION_PAGE_SIZE,
  SETTLEMENT_LEDGER_PAGE_SIZE,
  SETTLEMENT_LIST_PAGE_SIZE,
  SETTLEMENT_ORDER_PAGE_SIZE,
  clampSettlementLimit,
  clampSettlementOffset,
  isSettlementUuid,
  parseSettlementDay,
  parseSettlementIncludeTest,
  parseSettlementSource,
  parseSettlementUnit,
  parseSettlementView,
} from "@/lib/finance/settlement/settlement-contract";

import {
  CASH_CHARGE_ADMIN_ACTIONABLE,
  COIN_WITHDRAWAL_ADMIN_ACTIONABLE,
  POINT_CHARGE_ADMIN_ACTIONABLE,
  SETTLEMENT_REVIEW_ADMIN_ACTIONABLE,
} from "@/lib/admin/admin-ops-actionable-status";

const FINANCE_QUEUE_STATUS_PARAMS = {
  point_charge_statuses: [...POINT_CHARGE_ADMIN_ACTIONABLE],
  cash_charge_statuses: [...CASH_CHARGE_ADMIN_ACTIONABLE],
  coin_withdrawal_statuses: [...COIN_WITHDRAWAL_ADMIN_ACTIONABLE],
  settlement_review_statuses: [...SETTLEMENT_REVIEW_ADMIN_ACTIONABLE],
};

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTION_CODE = /^[a-z_]{2,64}(\.[a-z_]{2,64})?$/;

/**
 * GET /api/admin/finance/settlement?view=… — 결제·정산 한 화면(/admin/finance) 읽기 전용 집계. business 권한.
 * DB 함수(service_role 전용, 읽기 전용): supabase/migrations/20271202140000_admin_finance_settlement_rpcs.sql
 *
 * DB 보완(시험 포함·Cash·Coin 잔액·환불 건수·회원 포인트 줄·매장 정보): 20271202150000_admin_finance_settlement_test_balance.sql
 * DB 보완(삭제 전 보관 기록·시험 지급·근거 끊김): 20271202160000_admin_finance_settlement_archive_test_orphan.sql
 *
 * view: summary · member_ledger · member_list · store_ledger · store_list · store_orders · queue · actions · member_points · store_info
 * 공통: from·to (YYYY-MM-DD, 필리핀 날짜, 포함) · unit (day|week|month) · test (1 = 시험 포함) · src (archive = 삭제 전 보관 기록) · limit · offset
 * src=archive 는 보관 기록 화면과 같이 최고관리자만. 처리 대기·관리자 조치는 지금 할 일이라 운영 현재만 읽는다.
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const sp = new URL(req.url).searchParams;
  const view = parseSettlementView(sp.get("view"));
  if (!view) return NextResponse.json({ ok: false, error: "invalid_view" }, { status: 400 });

  const fromRaw = (sp.get("from") ?? "").trim();
  const toRaw = (sp.get("to") ?? "").trim();
  const from = parseSettlementDay(fromRaw);
  const to = parseSettlementDay(toRaw);
  // 형식이 틀린 날짜를 「전체 기간」으로 바꿔 읽지 않는다
  if ((fromRaw && !from) || (toRaw && !to)) return NextResponse.json({ ok: false, error: "invalid_date" }, { status: 400 });
  if (from && to && from > to) return NextResponse.json({ ok: false, error: "invalid_range" }, { status: 400 });
  const unit = parseSettlementUnit(sp.get("unit"));
  const includeTest = parseSettlementIncludeTest(sp.get("test"));
  const archive = parseSettlementSource(sp.get("src")) === "archive";
  // 보관 기록 = 최고관리자만 (같은 로그인 확인 결과로 판단 — 관리자 확인을 두 번 부르지 않는다)
  if (archive && !gate.actor.isSuperAdmin) {
    return NextResponse.json({ ok: false, error: "super_admin_only" }, { status: 403 });
  }
  const offset = clampSettlementOffset(sp.get("offset"));
  const q = (sp.get("q") ?? "").trim().slice(0, 80) || null;
  const activeOnly = sp.get("active") === "1";
  const userIdRaw = sp.get("user_id");
  const storeIdRaw = sp.get("store_id");
  if ((userIdRaw && !isSettlementUuid(userIdRaw)) || (storeIdRaw && !isSettlementUuid(storeIdRaw))) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }
  const userId = userIdRaw ? userIdRaw.trim() : null;
  const storeId = storeIdRaw ? storeIdRaw.trim() : null;
  const sb = gate.sb;

  const fail = (code = "load_failed") => NextResponse.json({ ok: false, error: code }, { status: 500 });

  if (view === "summary") {
    const [m, s, qc] = await Promise.all([
      sb.rpc("admin_finance_member_ledger", {
        p_from: from,
        p_to: to,
        p_unit: unit,
        p_user_id: null,
        p_limit: 0,
        p_offset: 0,
        p_include_test: includeTest,
        p_archive: archive,
      }),
      sb.rpc("admin_finance_store_ledger", {
        p_from: from,
        p_to: to,
        p_unit: unit,
        p_store_id: null,
        p_limit: 0,
        p_offset: 0,
        p_include_test: includeTest,
        p_archive: archive,
      }),
      // 상태 목록 = 처리 대기 단일 정의 상수 (종·사이드바 숫자와 같은 값 · 재감사 v2 §3 · DB 20271204210000)
      sb.rpc("admin_finance_queue_counts", { p_include_test: includeTest, p: FINANCE_QUEUE_STATUS_PARAMS }),
    ]);
    if (m.error || s.error || qc.error) {
      console.error("[finance-settlement] summary", m.error?.message ?? "", s.error?.message ?? "", qc.error?.message ?? "");
      return fail();
    }
    return NextResponse.json({ ok: true, member: m.data, store: s.data, queue: qc.data, can_archive: gate.actor.isSuperAdmin });
  }

  let rpc: { name: string; args: Record<string, unknown> };
  switch (view) {
    case "member_ledger":
      rpc = {
        name: "admin_finance_member_ledger",
        args: {
          p_from: from,
          p_to: to,
          p_unit: unit,
          p_user_id: userId,
          p_limit: clampSettlementLimit(sp.get("limit"), SETTLEMENT_LEDGER_PAGE_SIZE),
          p_offset: offset,
          p_include_test: includeTest,
          p_archive: archive,
        },
      };
      break;
    case "member_list":
      rpc = {
        name: "admin_finance_member_list",
        args: {
          p_from: from,
          p_to: to,
          p_q: q,
          p_active_only: activeOnly,
          p_limit: clampSettlementLimit(sp.get("limit"), SETTLEMENT_LIST_PAGE_SIZE),
          p_offset: offset,
          p_include_test: includeTest,
          p_archive: archive,
        },
      };
      break;
    case "store_ledger":
      rpc = {
        name: "admin_finance_store_ledger",
        args: {
          p_from: from,
          p_to: to,
          p_unit: unit,
          p_store_id: storeId,
          p_limit: clampSettlementLimit(sp.get("limit"), SETTLEMENT_LEDGER_PAGE_SIZE),
          p_offset: offset,
          p_include_test: includeTest,
          p_archive: archive,
        },
      };
      break;
    case "store_list":
      rpc = {
        name: "admin_finance_store_list",
        args: {
          p_from: from,
          p_to: to,
          p_q: q,
          p_active_only: activeOnly,
          p_limit: clampSettlementLimit(sp.get("limit"), SETTLEMENT_LIST_PAGE_SIZE),
          p_offset: offset,
          p_include_test: includeTest,
          p_archive: archive,
        },
      };
      break;
    case "store_orders":
      if (!storeId) return NextResponse.json({ ok: false, error: "store_id_required" }, { status: 400 });
      rpc = {
        name: "admin_finance_store_order_settlement",
        args: {
          p_store_id: storeId,
          p_from: from,
          p_to: to,
          p_limit: clampSettlementLimit(sp.get("limit"), SETTLEMENT_ORDER_PAGE_SIZE),
          p_offset: offset,
          p_archive: archive,
        },
      };
      break;
    case "queue":
      rpc = { name: "admin_finance_queue_counts", args: { p_include_test: includeTest } };
      break;
    case "member_points":
      if (!userId) return NextResponse.json({ ok: false, error: "user_id_required" }, { status: 400 });
      rpc = {
        name: "admin_finance_member_point_lines",
        args: {
          p_user_id: userId,
          p_limit: clampSettlementLimit(sp.get("limit"), SETTLEMENT_ACTION_PAGE_SIZE),
          p_offset: offset,
          p_include_test: includeTest,
          p_archive: archive,
        },
      };
      break;
    case "store_info":
      if (!storeId) return NextResponse.json({ ok: false, error: "store_id_required" }, { status: 400 });
      rpc = { name: "admin_finance_store_info", args: { p_store_id: storeId, p_archive: archive } };
      break;
    case "actions": {
      const action = (sp.get("action") ?? "").trim();
      const targetType = (sp.get("target_type") ?? "").trim();
      if ((action && !ACTION_CODE.test(action)) || (targetType && !ACTION_CODE.test(targetType))) {
        return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400 });
      }
      rpc = {
        name: "admin_finance_action_log",
        args: {
          p_action: action || null,
          p_target_type: targetType || null,
          p_limit: clampSettlementLimit(sp.get("limit"), SETTLEMENT_ACTION_PAGE_SIZE),
          p_offset: offset,
        },
      };
      break;
    }
    default:
      return NextResponse.json({ ok: false, error: "invalid_view" }, { status: 400 });
  }

  const { data, error } = await sb.rpc(rpc.name, rpc.args);
  if (error) {
    console.error("[finance-settlement]", view, error.message ?? "");
    return fail();
  }
  return NextResponse.json({ ok: true, data });
}
