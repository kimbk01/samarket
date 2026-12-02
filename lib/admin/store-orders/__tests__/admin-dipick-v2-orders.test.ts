/**
 * DIPICK 어드민 감사 v2 주문-2·4·5·7 — 주문번호 찾기 · 주문 고객 계약 · 처리 기록 검색 한도 · 죽은 API 삭제.
 */
import "@/lib/i18n/admin-catalog";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { makeFakeSupabase } from "@/lib/admin/__tests__/r7-delivery-b-fake-supabase";
import {
  ADMIN_ORDER_BUYERS_DEFAULT_PERIOD,
  ADMIN_ORDER_BUYERS_PAGE_RPC,
  adminOrderBuyersQueryToParams,
  adminOrderBuyersRpcArgs,
  mapAdminOrderBuyerRow,
  parseAdminOrderBuyersQuery,
} from "@/lib/admin/store-orders/admin-store-order-buyers-contract";
import { loadAdminOrderBuyersPage } from "@/lib/admin/store-orders/load-admin-store-order-buyers";
import {
  ADMIN_ORDER_AUDIT_ORDER_MATCH_LIMIT,
  loadAdminOrderAuditPage,
  parseAdminOrderAuditQuery,
} from "@/lib/admin/store-orders/load-admin-store-order-audit";
import { resolveAdminStoreOrderNo } from "@/lib/admin/store-orders/resolve-admin-store-order-no";
import { loadOrderMoneyChain } from "@/lib/finance/order-money-chain/load-order-money-chain";
import { ADMIN_FINANCE_NAV } from "@/lib/finance/routes";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");
const O1 = "a0000000-0000-4000-8000-000000000001";
const O2 = "a0000000-0000-4000-8000-000000000002";
const S1 = "b0000000-0000-4000-8000-000000000001";
const S2 = "b0000000-0000-4000-8000-000000000002";

describe("주문-4 주문 고객 계약", () => {
  it("기본 = 최근 30일 · 전체 구분 · 50건, 주소에는 기본값을 쓰지 않는다", () => {
    const q = parseAdminOrderBuyersQuery(new URLSearchParams(""));
    expect(q).toMatchObject({ tab: "all", period: ADMIN_ORDER_BUYERS_DEFAULT_PERIOD, page: 1, pageSize: 50, q: "" });
    expect(adminOrderBuyersQueryToParams(q).toString()).toBe("");
  });

  it("잘못된 값은 기본값, 페이지 크기는 20/50/100 만", () => {
    const q = parseAdminOrderBuyersQuery(new URLSearchParams("tab=x&period=zzz&page_size=999&page=-3"));
    expect(q).toMatchObject({ tab: "all", period: "last_30_days", pageSize: 50, page: 1 });
  });

  it("RPC 인자 = 기간 경계 · 검색 · 구분 · 페이지", () => {
    const q = parseAdminOrderBuyersQuery(new URLSearchParams("tab=cancel_refund&q=kim&period=all&page=3&page_size=20"));
    expect(adminOrderBuyersRpcArgs(q)).toEqual({
      p_as_of: null,
      p_from: null,
      p_to: null,
      p_q: "kim",
      p_tab: "cancel_refund",
      p_limit: 20,
      p_offset: 40,
    });
  });

  it("행은 SQL 값 그대로 (금액·건수 계산 없음)", () => {
    expect(mapAdminOrderBuyerRow({ buyer_user_id: O1, buyer_label: "kim", paid_amount: "1050", order_count: 3 })).toMatchObject({
      buyer_user_id: O1,
      buyer_label: "kim",
      paid_amount: 1050,
      order_count: 3,
      cancelled_count: 0,
      first_order_at: null,
    });
  });

  it("함수가 없으면 rpc_missing (API 503) — 다른 조회로 대신하지 않는다", async () => {
    const f = makeFakeSupabase({}, () => ({
      data: null,
      error: { message: `Could not find the function public.${ADMIN_ORDER_BUYERS_PAGE_RPC}(...) in the schema cache` },
    }));
    const out = await loadAdminOrderBuyersPage(f.sb as never, parseAdminOrderBuyersQuery(new URLSearchParams("")));
    expect(out).toMatchObject({ ok: false, error: "rpc_missing" });
    expect(f.calls).toHaveLength(0);
  });

  it("마이그레이션: 읽기 전용 · service_role 만 · 롤백 파일 있음", () => {
    const sql = read("supabase/migrations/20271202230000_admin_store_order_buyers_page.sql");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.admin_store_order_buyers_page(");
    expect(sql).toContain("STABLE");
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.admin_store_order_buyers_page\([^)]*\) FROM PUBLIC, anon, authenticated;/);
    expect(sql).toMatch(/GRANT EXECUTE ON FUNCTION public\.admin_store_order_buyers_page\([^)]*\) TO service_role;/);
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\s/i);
    expect(read("supabase/rollback/20271202230000_admin_store_order_buyers_page_rollback.sql")).toContain(
      "DROP FUNCTION IF EXISTS public.admin_store_order_buyers_page("
    );
  });
});

describe("주문-2 주문번호로 찾기", () => {
  it("주문번호 정확히 일치 → 여러 매장이면 모두, 매장을 고르면 그 매장만", async () => {
    const f = makeFakeSupabase({
      store_orders: [
        { id: O1, order_no: "SO-1", store_id: S1, created_at: "2026-12-01T00:00:00Z" },
        { id: O2, order_no: "SO-1", store_id: S2, created_at: "2026-12-01T01:00:00Z" },
      ],
      stores: [
        { id: S1, store_name: "A" },
        { id: S2, store_name: "B" },
      ],
    });
    const all = await resolveAdminStoreOrderNo(f.sb as never, { orderNo: "SO-1" });
    expect(all.ok && all.matches.map((m) => m.store_name).sort()).toEqual(["A", "B"]);
    const one = await resolveAdminStoreOrderNo(f.sb as never, { orderNo: "SO-1", storeId: S2 });
    expect(one.ok && one.matches.map((m) => m.id)).toEqual([O2]);
  });

  it("금액 추적 로더: 주문번호가 1건이면 그 주문, 2건 이상이면 찾지 않음, 매장이 다르면 찾지 않음", async () => {
    const tables = {
      store_orders: [
        { id: O1, order_no: "SO-1", store_id: S1, order_status: "completed", payment_amount: 100 },
        { id: O2, order_no: "SO-2", store_id: S2, order_status: "completed", payment_amount: 200 },
        { id: "a0000000-0000-4000-8000-000000000003", order_no: "SO-2", store_id: S1, order_status: "completed", payment_amount: 300 },
      ],
      stores: [{ id: S1, store_name: "A" }, { id: S2, store_name: "B" }],
      store_settlements: [],
      store_order_items: [],
      store_sale_fee_obligations: [],
      store_economic_point_ledger: [],
      business_cash_ledger: [],
    };
    const f = makeFakeSupabase(tables);
    expect((await loadOrderMoneyChain(f.sb as never, { orderId: "SO-1" }))?.orderId).toBe(O1);
    expect(await loadOrderMoneyChain(f.sb as never, { orderId: "SO-2" })).toBeNull();
    expect((await loadOrderMoneyChain(f.sb as never, { orderId: "SO-2", storeId: S2 }))?.orderId).toBe(O2);
    expect(await loadOrderMoneyChain(f.sb as never, { orderId: O1, storeId: S2 })).toBeNull();
    expect(await loadOrderMoneyChain(f.sb as never, { orderId: "SO-1", forOwnerStoreId: S2 })).toBeNull();
  });

  it("주문-3 재무 탭 이름은 키로만 — 주문 탭 = 「주문별 금액 추적」", () => {
    expect(ADMIN_FINANCE_NAV.some((n) => n.key === "orders")).toBe(true);
    expect(read("components/finance/FinanceAdminNav.tsx")).toContain('orders: { key: "admin_dv2_orders_fin_nav_orders" }');
    expect(read("lib/finance/routes.ts")).not.toContain("주문별 정산");
  });
});

describe("주문-5 처리 기록 주문번호 검색", () => {
  it("정확히 일치하는 주문번호를 먼저 찾는다 (일부 일치 상한과 무관)", async () => {
    const f = makeFakeSupabase({
      store_orders: [{ id: O1, order_no: "SO-1" }],
      audit_logs: [{ id: "l1", target_type: "store_order", target_id: O1, action: "store_order.admin_note", created_at: "2026-12-01T00:00:00Z" }],
    });
    const out = await loadAdminOrderAuditPage(f.sb as never, parseAdminOrderAuditQuery(new URLSearchParams("q=SO-1")));
    expect(out.ok && out.rows.map((r) => r.order_no)).toEqual(["SO-1"]);
    expect(f.calls.find((c) => c.table === "store_orders")?.ops.some(([op]) => op === "eq")).toBe(true);
  });

  it("일부 일치가 상한을 넘으면 잘린 결과 대신 「더 길게 입력」 표시", async () => {
    const many = Array.from({ length: ADMIN_ORDER_AUDIT_ORDER_MATCH_LIMIT + 1 }, (_, i) => ({
      id: `c0000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      order_no: `SO-${i}`,
    }));
    const f = makeFakeSupabase({ store_orders: many, audit_logs: [] });
    const out = await loadAdminOrderAuditPage(f.sb as never, parseAdminOrderAuditQuery(new URLSearchParams("q=SO")));
    expect(out).toMatchObject({ ok: true, total: 0, rows: [], orderMatchesOverLimit: true });
    expect(f.calls.some((c) => c.table === "audit_logs")).toBe(false);
    expect(f.limitCalls().every((l) => l.n === ADMIN_ORDER_AUDIT_ORDER_MATCH_LIMIT + 1)).toBe(true);
  });
});

describe("주문-7 호출처 없던 주문 목록 API 삭제", () => {
  it("GET /api/admin/store-orders · /list 파일 없음", () => {
    expect(existsSync(resolve(process.cwd(), "app/api/admin/store-orders/route.ts"))).toBe(false);
    expect(existsSync(resolve(process.cwd(), "app/api/admin/store-orders/list/route.ts"))).toBe(false);
    expect(read("docs/admin/admin-dead-code-register.md")).toContain("`GET /api/admin/store-orders/list`");
  });
});
