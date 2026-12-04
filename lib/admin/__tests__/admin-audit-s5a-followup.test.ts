/**
 * 어드민 감사 5단계 A 묶음 후속 (2026-12-03):
 * ① 재무 관제 미납 숫자 = 미납 화면과 같은 정의(store_commission_ledger_page · p_state=outstanding) · 요청 수 그대로
 * ② 새 오류 코드 화면 문구 (media_remove_only · already_answered · status_changed)
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";

vi.mock("@/lib/finance/today-summary/load-finance-today-summary", () => ({
  loadFinanceTodaySummary: async () => ({ day: "2026-12-03", cashInMinor: 0, cashOutMinor: 0, coinEarned: 0, coinConverted: 0, unavailable: false }),
}));
vi.mock("@/lib/stores/commission/load-store-commission-ledger", async (orig) => {
  const actual = await orig<Record<string, unknown>>();
  return { ...actual, loadStorePlatformPayable: async () => null };
});
const requireAdminPermission = vi.fn();
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: (...a: unknown[]) => requireAdminPermission(...a),
}));

/** 목록 조회는 빈 결과 · RPC 는 이름별 결과 (옛 미납 합계 함수는 다른 숫자를 돌려 정의 차이를 드러낸다) */
function fakeSb() {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "order", "range", "limit", "gt", "gte", "lt", "or", "is", "not", "neq"]) {
    chain[m] = vi.fn(() => chain);
  }
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null, count: 0 });
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === "store_commission_ledger_page") {
      return {
        data: {
          total: 3,
          rows: [],
          summary: { count: 3, net_commission_minor: 900, fee_paid_minor: 200, fee_outstanding_minor: 700, _args: args },
        },
        error: null,
      };
    }
    if (name === "admin_finance_outstanding_sums") {
      return { data: { count: 5, due_minor: 1500, paid_minor: 100, outstanding_minor: 1400 }, error: null };
    }
    return { data: null, error: null };
  });
  return { from: vi.fn(() => chain), rpc };
}

beforeEach(() => vi.clearAllMocks());

describe("① 재무 관제 미납 = 미납 화면 정의", () => {
  it("같은 조건(전체 매장·전체 기간)이면 재무 관제 미납 숫자 = 미납 화면 합계", async () => {
    const sb = fakeSb();
    const { loadFinanceControlPlane } = await import("@/lib/admin/finance-control-plane/load-finance-control-plane");
    const model = await loadFinanceControlPlane(sb as never);

    requireAdminPermission.mockResolvedValue({ ok: true, sb });
    const { GET } = await import("@/app/api/admin/finance/outstanding/route");
    const json = (await (await GET(new NextRequest("https://x.test/api/admin/finance/outstanding"))).json()) as {
      sums: { outstandingMinor: number };
    };

    expect(model.obligations.outstandingMinor).toBe(700);
    expect(model.obligations.outstandingMinor).toBe(json.sums.outstandingMinor);
    const names = sb.rpc.mock.calls.map((c) => c[0]);
    expect(names).not.toContain("admin_finance_outstanding_sums");
    // 두 곳 모두 같은 함수·같은 조건 (매장 null · 기간 null · 상태 outstanding)
    const ledgerCalls = sb.rpc.mock.calls.filter((c) => c[0] === "store_commission_ledger_page").map((c) => c[1] as Record<string, unknown>);
    // 재무 관제 2번(합계 · 가장 오래된 미납 줄) + 미납 화면 1번 — 모두 같은 함수·같은 조건
    expect(ledgerCalls).toHaveLength(3);
    for (const a of ledgerCalls) {
      expect(a).toMatchObject({ p_store_ids: null, p_from: null, p_to: null, p_state: "outstanding", p_order_no: null });
    }
  });

  it("재무 관제 미납 = 원장 함수만 (합계 1회 + 줄 1회 · 원천 표 직접 읽기 없음 · 재감사 v2 §3)", () => {
    const src = readFileSync(join(process.cwd(), "lib/admin/finance-control-plane/load-finance-control-plane.ts"), "utf8");
    expect(src).not.toContain('"admin_finance_outstanding_sums"');
    expect((src.match(/sb\.rpc\(/g) ?? []).length).toBe(2);
    expect(src).not.toContain('from("store_sale_fee_obligations")');
  });
});

describe("② 새 오류 코드 화면 문구", () => {
  const GENERIC_KO = adminOperatorErrorMessage("some_unknown_code", true);
  const GENERIC_EN = adminOperatorErrorMessage("some_unknown_code", false);
  it.each(["media_remove_only", "media_fields_required", "already_answered", "status_changed"])("%s", (code) => {
    expect(adminOperatorErrorMessage(code, true)).not.toBe(GENERIC_KO);
    expect(adminOperatorErrorMessage(code, false)).not.toBe(GENERIC_EN);
  });
});
