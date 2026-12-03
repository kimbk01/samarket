import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { parseMemberOpsListPage } from "@/lib/admin/member-ops-list/member-ops-list-page";
import {
  OUTSTANDING_LEDGER_RPC,
  outstandingLedgerArgs,
  outstandingSumsFromLedgerSummary,
} from "@/lib/finance/admin-finance-outstanding-ledger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/finance/outstanding — 미납 수수료 목록 (호출자: `AdminFinanceOutstandingView` 하나).
 * R7 목록 표준: `limit`(20/50/100, 그 외 20)·`offset` 서버 페이지 + `total`.
 *
 * 어드민 감사 5단계 G4 (2026-12-03): 미납을 두 SQL 이 따로 계산하던 것을 없앤다. 수수료 내역·검토(DIPICK) 화면과
 * 같은 `store_commission_ledger_page(p_state='outstanding')` 한 번으로 줄·건수·합계를 받는다(예전 3회 → 1회).
 * 기준 = 그 함수의 「미납」 상태: 검토 필요 행 제외 · 남은 금액 > 0 · 주문·매장이 있는 행. 매장 지정 = 그 매장의 미납.
 * 응답 모양은 그대로 — 줄(store_name·부과·Fee Due·Cash Paid·Remaining·status)과 `sums`(count·dueMinor·paidMinor·outstandingMinor).
 *   부과(original_fee_due_minor) = 함수의 `fee_charged`(원래 부과) · Fee Due = 부과 − 환급 − 미납 취소(순수수료)
 *   · `sums.dueMinor` = `net_commission_minor`(같은 순수수료 정의). 수수료 금액은 읽기만 한다(SSOT: TS 에서 쓰지 않음).
 */
type LedgerRow = {
  id: string;
  store_id: string;
  store_name: string | null;
  order_id: string;
  created_at: string;
  fee_charged: number | null;
  fee_paid_minor: number | null;
  fee_outstanding_minor: number | null;
  adj_cash: number | null;
  adj_cancel: number | null;
  status: string;
};

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const sp = new URL(req.url).searchParams;
  const page = parseMemberOpsListPage(sp);
  const storeId = sp.get("storeId")?.trim() ?? "";

  const { data, error } = await gate.sb.rpc(
    OUTSTANDING_LEDGER_RPC,
    outstandingLedgerArgs({ storeId: storeId || null, limit: page.limit, offset: page.offset })
  );
  if (error) {
    return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
  }

  const body = (data ?? {}) as { total?: unknown; summary?: Record<string, unknown> | null; rows?: unknown };
  const raw = (Array.isArray(body.rows) ? body.rows : []) as LedgerRow[];
  const rows = raw.map((r) => {
    const charged = num(r.fee_charged);
    return {
      id: r.id,
      store_id: r.store_id,
      store_name: (r.store_name ?? "").trim() || null,
      order_id: r.order_id,
      /** 부과 수수료 (원래 매긴 금액 · 환급·취소 전). */
      original_fee_due_minor: charged,
      /** Fee Due = 순수수료 (부과 − 환급 − 미납 취소). */
      fee_due_minor: charged - num(r.adj_cash) - num(r.adj_cancel),
      fee_paid_minor: num(r.fee_paid_minor),
      fee_outstanding_minor: num(r.fee_outstanding_minor),
      status: r.status,
      created_at: r.created_at,
    };
  });

  const sums = outstandingSumsFromLedgerSummary(body.summary);

  return NextResponse.json({
    ok: true,
    rows,
    total: body.total == null ? rows.length : Math.trunc(num(body.total)),
    sums,
    limit: page.limit,
    offset: page.offset,
  });
}
