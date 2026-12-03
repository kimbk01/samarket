/**
 * GET /api/admin/finance/outstanding — 목록 계약.
 * R7: limit(20/50/100)/offset + total. 예전 100건 고정 상한 없음.
 * 어드민 감사 5단계 G4 (2026-12-03): 미납을 두 SQL 이 따로 계산하던 것을 없앤다 — 수수료 내역(DIPICK)과 같은
 * `store_commission_ledger_page(p_state='outstanding')` 한 번으로 줄·건수·합계를 함께 받는다
 * (예전: store_sale_fee_obligations status=open 목록 + admin_finance_outstanding_sums + 매장 이름 = 3회).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requireAdminPermission = vi.fn();
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: (...a: unknown[]) => requireAdminPermission(...a),
}));

import { GET } from "@/app/api/admin/finance/outstanding/route";

const rpc = vi.fn();
const from = vi.fn();

function ledgerBody(offset: number, limit: number, total = 150) {
  const rows = [];
  for (let i = offset; i < Math.min(offset + limit, total); i += 1) {
    rows.push({
      id: `o${i}`,
      store_id: "s1",
      store_name: "Store One",
      order_id: `ord${i}`,
      order_no: `N${i}`,
      created_at: "2026-12-01T00:00:00Z",
      fee_charged: 100,
      fee_paid_minor: 30,
      fee_outstanding_minor: 70,
      adj_cash: null,
      adj_cancel: null,
      status: "open",
      state: "outstanding",
    });
  }
  return {
    total,
    summary: {
      count: total,
      fee_charged_minor: 15000,
      fee_paid_minor: 4500,
      fee_outstanding_minor: 10500,
      net_commission_minor: 15000,
      review_count: 0,
    },
    rows,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockImplementation(async (_fn: string, args: { p_offset: number; p_limit: number }) => ({
    data: ledgerBody(args.p_offset, args.p_limit),
    error: null,
  }));
  requireAdminPermission.mockResolvedValue({ ok: true, sb: { rpc, from } });
});

describe("GET /api/admin/finance/outstanding", () => {
  it("G4: 수수료 내역과 같은 DB 함수 하나 — store_commission_ledger_page(p_state='outstanding') · 다른 조회 없음", async () => {
    await GET(new NextRequest("https://x.test/api/admin/finance/outstanding"));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("store_commission_ledger_page", {
      p_store_ids: null,
      p_from: null,
      p_to: null,
      p_state: "outstanding",
      p_order_no: null,
      p_limit: 20,
      p_offset: 0,
    });
    expect(from).not.toHaveBeenCalled();
  });

  it("매장 지정 → p_store_ids=[매장] (그 매장의 미납만, 같은 함수)", async () => {
    await GET(new NextRequest("https://x.test/api/admin/finance/outstanding?storeId=s1"));
    expect(rpc).toHaveBeenCalledWith(
      "store_commission_ledger_page",
      expect.objectContaining({ p_store_ids: ["s1"], p_state: "outstanding" })
    );
  });

  it("limit=100&offset=100 → 50건 + total 150 (100건 상한 없음)", async () => {
    const res = await GET(new NextRequest("https://x.test/api/admin/finance/outstanding?limit=100&offset=100"));
    const json = (await res.json()) as { rows: unknown[]; total: number; limit: number; offset: number };
    expect(json.total).toBe(150);
    expect(json.rows).toHaveLength(50);
    expect([json.limit, json.offset]).toEqual([100, 100]);
  });

  it("줄 모양 유지 — 화면 칸(store_name·부과·Fee Due·Cash Paid·Remaining·상태)", async () => {
    const json = (await (await GET(new NextRequest("https://x.test/api/admin/finance/outstanding"))).json()) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(json.rows[0]).toMatchObject({
      id: "o0",
      store_id: "s1",
      store_name: "Store One",
      order_id: "ord0",
      original_fee_due_minor: 100,
      fee_due_minor: 100,
      fee_paid_minor: 30,
      fee_outstanding_minor: 70,
      status: "open",
      created_at: "2026-12-01T00:00:00Z",
    });
  });

  it("합계 sums = 같은 함수의 summary (모양 유지: count·dueMinor(순수수료)·paidMinor·outstandingMinor)", async () => {
    const json = (await (await GET(new NextRequest("https://x.test/api/admin/finance/outstanding"))).json()) as {
      sums: unknown;
    };
    expect(json.sums).toEqual({ count: 150, dueMinor: 15000, paidMinor: 4500, outstandingMinor: 10500 });
  });

  it("DB 함수 실패 → 500 db_error", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    const res = await GET(new NextRequest("https://x.test/api/admin/finance/outstanding"));
    expect(res.status).toBe(500);
  });
});
