import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { makeFakeSupabase } from "@/lib/admin/__tests__/r7-delivery-b-fake-supabase";
import { mergeSalesWithCommission } from "@/lib/stores/sales/merge-sales-commission";
import { obligationStatusLabel } from "@/lib/finance/admin-finance-period-sums";
import { adminOrderOpsSettlementsHref } from "@/lib/admin/store-orders/admin-store-order-ops-contract";
import { loadStoreHubSummary } from "@/lib/admin-business/load-store-hub-summary";
import { loadStoreStatement } from "@/lib/finance/store-statement/load-store-statement";
import { loadDailyStatements } from "@/lib/finance/daily-statement/load-daily-statement";
import { loadOrderMoneyChain } from "@/lib/finance/order-money-chain/load-order-money-chain";
import { resolveStoreCommissionPeriod } from "@/lib/stores/commission/store-commission-ledger-query";

/**
 * 수수료 감면 작업 §4-3 S1~S11·I (2026-11-30) — 관리자·사장님·정산 화면이 같은 기간·같은 금액.
 * 설계: docs/audit/delivery-fee-relief-design-2026-11-30.md
 */
const STORE = "e0000000-0000-4000-8000-0000000000bb";
const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

const breakdownRow = (bucket: string, over: Record<string, number> = {}) => ({
  bucket,
  count: 2,
  fee_charged_minor: 1000,
  net_commission_minor: 800,
  standard_fee_minor: 1500,
  relief_minor: 500,
  relief_voided_minor: 100,
  net_relief_minor: 400,
  ...over,
});

describe("S6 — 사장님 매출: 수수료 버킷도 줄로 (줄 합 = 합계)", () => {
  const zero = {
    createdCount: 0,
    cancelledCount: 0,
    completedCount: 0,
    grossSalesPhp: 0,
    refundedCount: 0,
    refundedPhp: 0,
    netSalesPhp: 0,
    avgOrderValuePhp: 0,
  };
  it("매출 없는 날 부과된 수수료가 줄로 들어가고 최신순, 순감면액도 같은 버킷", () => {
    const merged = mergeSalesWithCommission(
      { totals: { ...zero, completedCount: 1 }, rows: [{ bucket: "2026-11-03", ...zero, completedCount: 1 }] },
      [
        { bucket: "2026-11-03", netCommissionMinor: 500, netReliefMinor: 0 },
        { bucket: "2026-11-04", netCommissionMinor: 700, netReliefMinor: 300 },
      ]
    );
    expect(merged.rows.map((r) => r.bucket)).toEqual(["2026-11-04", "2026-11-03"]);
    expect(merged.rows[0]).toMatchObject({ completedCount: 0, netCommissionMinor: 700, netReliefMinor: 300 });
    const rowNet = merged.rows.reduce((n, r) => n + r.netCommissionMinor, 0);
    const rowRelief = merged.rows.reduce((n, r) => n + r.netReliefMinor, 0);
    expect(rowNet).toBe(merged.totals.netCommissionMinor);
    expect(rowRelief).toBe(merged.totals.netReliefMinor);
    expect(merged.totals).toMatchObject({ netCommissionMinor: 1200, netReliefMinor: 300 });
  });

  it("route 가 합치기 함수를 쓰고 줄을 버리지 않는다", () => {
    const route = read("app/api/me/stores/[storeId]/sales/route.ts");
    expect(route).toContain("mergeSalesWithCommission(sales, commission)");
    expect(route).not.toContain("feeByBucket.get(r.bucket) ?? 0");
  });
});

describe("상태 이름 — relief·no_fee 원시 코드 노출 금지", () => {
  it("정산 원장과 같은 이름", () => {
    expect(obligationStatusLabel("relief", true)).toBe("감면(무료)");
    expect(obligationStatusLabel("no_fee", false)).toBe("No fee");
    expect(obligationStatusLabel("open", true)).not.toBe("open");
  });
});

describe("S10 — 주문 운영 수수료 카드 → 정산 원장 같은 기간", () => {
  const now = new Date("2026-11-30T04:00:00Z"); // 2026-11-30 12:00 PHT
  it("최근 7일 = PHT 날짜 범위(custom) + 매장", () => {
    expect(
      adminOrderOpsSettlementsHref({ period: "last_7_days", fromDay: null, toDay: null, storeId: STORE }, now)
    ).toBe(`/admin/store-settlements?store_id=${STORE}&period=custom&from=2026-11-24&to=2026-11-30`);
  });
  it("사용자 지정 = 같은 날짜 · 전체 = 기간 없음", () => {
    expect(
      adminOrderOpsSettlementsHref({ period: "custom", fromDay: "2026-11-01", toDay: "2026-11-03", storeId: null }, now)
    ).toBe("/admin/store-settlements?period=custom&from=2026-11-01&to=2026-11-03");
    expect(adminOrderOpsSettlementsHref({ period: "all", fromDay: null, toDay: null, storeId: null }, now)).toBe(
      "/admin/store-settlements"
    );
  });
  it("카드에 「주문 시각 기준」 표기", () => {
    expect(read("components/admin/store-orders/AdminOrderOpsScreen.tsx")).toContain(
      'href: adminOrderOpsSettlementsHref(applied)'
    );
    expect(read("components/admin/store-orders/AdminOrderOpsScreen.tsx")).toContain("admin_fin_cons_order_time_basis");
  });
});

describe("S5·G — 매장 허브: 이번 달 = 원장 breakdown 한 행, 미납 = store_cash_position, 요율 = schedule", () => {
  it("TS 행 합산 없이 SQL 값 그대로 · 원장 기본(this_month)과 같은 기간", async () => {
    const f = makeFakeSupabase(
      {
        store_sale_fee_obligations: [{ id: "o1", store_id: STORE, adjustment_status: "review_required" }],
        store_inquiries: [],
        audit_logs: [],
      },
      (name, args) => {
        if (name === "store_commission_breakdown") return { data: [breakdownRow(String((args.p_store_ids as string[])[0]))], error: null };
        if (name === "store_cash_position") return { data: { outstanding_minor: 2500, open_count: 3 }, error: null };
        if (name === "store_fee_relief_schedule")
          return {
            data: {
              store_id: STORE,
              normal_fee_percent: 7,
              current: { id: "r1", name_ko: "오픈 무료", name_en: "Launch free", kind: "free", starts_at: "2026-11-01T00:00:00Z", ends_at: "2027-03-01T00:00:00Z" },
              upcoming: [{ from: "2027-03-01T00:00:00Z", relief: null }],
            },
            error: null,
          };
        return { data: null, error: { message: "unknown" } };
      }
    );
    const s = await loadStoreHubSummary(f.sb as never, STORE, null);
    const month = resolveStoreCommissionPeriod("this_month", null, null);
    const bd = f.rpcCalls.find((c) => c.name === "store_commission_breakdown");
    expect(bd?.args).toMatchObject({ p_store_ids: [STORE], p_group: "store", p_from: month.fromIso, p_to: month.toIso });
    expect(s.commission).toMatchObject({
      monthChargedMinor: 1000,
      monthNetMinor: 800,
      monthNetReliefMinor: 400,
      outstandingMinor: 2500,
      outstandingCount: 3,
      reviewRequired: 1,
    });
    expect(s.feeSchedule?.normalFeePercent).toBe(7);
    expect(s.feeSchedule?.current?.nameEn).toBe("Launch free");
    expect(s.feeSchedule?.upcoming[0]).toEqual({ from: "2027-03-01T00:00:00Z", relief: null });
    // 금액 합계용 무제한·5000행 조회가 없어야 한다
    expect(f.limitCalls().some((l) => l.table === "store_sale_fee_obligations")).toBe(false);
  });
});

describe("S2·S4·S7·H — 매장·일별 명세서", () => {
  const fixture = () =>
    makeFakeSupabase(
      {
        stores: [{ id: STORE, store_name: "S", owner_user_id: null }],
        store_sale_fee_obligations: [{ id: "x", store_id: STORE, status: "open", fee_outstanding_minor: 999999 }],
        store_economic_point_ledger: [],
        business_cash_ledger: [],
      },
      (name, args) => {
        if (name === "store_platform_payable_page")
          return { data: { summary: { orders: 0, direct_collected_php: 0, platform_held_php: 0 }, total: 0, rows: [] }, error: null };
        if (name === "store_commission_breakdown")
          return { data: args.p_group === "store" ? [breakdownRow(STORE)] : [breakdownRow("2026-11-02")], error: null };
        if (name === "store_cash_position") return { data: { outstanding_minor: 1234, open_count: 1 }, error: null };
        return { data: null, error: { message: "unknown" } };
      }
    );

  it("매장: 부과(원래)·정상·감면·순감면·순수수료 = breakdown, 미납 = store_cash_position, 기간 끝 배타", async () => {
    const f = fixture();
    const st = await loadStoreStatement(f.sb as never, { storeId: STORE, fromIso: "2026-11-01T16:00:00Z", toIso: "2026-11-03T16:00:00Z" });
    expect(st?.sales).toMatchObject({ feeCharged: 10, settlementFee: 8, standardFee: 15, relief: 5, netRelief: 4, outstanding: 12.34 });
    const ledgerCalls = f.calls.filter((c) => c.table === "business_cash_ledger" || c.table === "store_economic_point_ledger");
    const withTo = ledgerCalls.filter((c) => c.ops.some(([op, a]) => (op === "lt" || op === "lte") && a[1] === "2026-11-03T16:00:00Z"));
    expect(withTo.length).toBe(2);
    expect(withTo.every((c) => c.ops.some(([op]) => op === "lt") && !c.ops.some(([op]) => op === "lte"))).toBe(true);
  });

  it("미납 SQL 실패 = null (목록 합으로 대신하지 않음)", async () => {
    const f = makeFakeSupabase({ stores: [{ id: STORE, store_name: "S" }] }, (name) => {
      if (name === "store_platform_payable_page") return { data: { summary: {}, total: 0, rows: [] }, error: null };
      if (name === "store_commission_breakdown") return { data: [], error: null };
      return { data: null, error: { message: "down" } };
    });
    const st = await loadStoreStatement(f.sb as never, { storeId: STORE, fromIso: "2026-11-01T16:00:00Z", toIso: "2026-11-02T16:00:00Z" });
    expect(st?.sales.outstanding).toBeNull();
  });

  it("일별: 같은 breakdown 행의 정상·감면·부과 칸 · 원장·의무 조회 끝 배타", async () => {
    const f = fixture();
    const rows = await loadDailyStatements(f.sb as never, { storeId: STORE, fromIso: "2026-11-01T16:00:00Z", toIso: "2026-11-03T16:00:00Z" });
    expect(rows.find((r) => r.date === "2026-11-02")).toMatchObject({ feeDue: 8, feeCharged: 10, standardFee: 15, relief: 5, netRelief: 4 });
    const lte = f.calls.filter((c) => c.ops.some(([op]) => op === "lte"));
    expect(lte).toEqual([]);
  });

  it("관리자 화면: 「부과 수수료」 자리에 순수수료를 쓰지 않는다", () => {
    const v = read("components/finance/AdminFinanceStoreViews.tsx");
    expect(v).not.toContain('t("admin_finance_fee_due_2")');
    expect(v).toContain('t("fee_relief_charged_fee")');
    expect(v).toContain("statement.sales.feeCharged");
  });
});

describe("S3·S4 — 미납 합계는 SQL 하나 (행 상한 목록 합 금지)", () => {
  it("재무 관제·관리자 매장 재무 API", () => {
    const cp = read("lib/admin/finance-control-plane/load-finance-control-plane.ts");
    // 어드민 감사 5단계 G4: 미납 화면과 같은 정의(store_commission_ledger_page · p_state=outstanding)의 합계 하나
    expect(cp).toContain("sb.rpc(OUTSTANDING_LEDGER_RPC, outstandingLedgerArgs({ storeId: null, limit: 1, offset: 0 }))");
    expect(cp).not.toMatch(/\[\.\.\.oblByStore\.values\(\)\]\.reduce/);
    const sf = read("app/api/admin/store-finance/route.ts");
    expect(sf).toContain("loadOpenSaleFeeTotalsFromCashPosition(gate.sb, storeId)");
    expect(sf).not.toContain("obligationRows.reduce");
  });
  it("S1 — 미납 화면 행에 부과(원래) 칸", () => {
    expect(read("app/api/admin/finance/outstanding/route.ts")).toContain("original_fee_due_minor");
    expect(read("components/finance/AdminFinanceOutstandingView.tsx")).toContain("obligationStatusLabel(r.status, ko)");
  });
});

describe("S11·J — 주문 돈 흐름: 수수료 = 의무 행 고정 스냅샷, 옛 정산은 참고", () => {
  const ORDER = "a0000000-0000-4000-8000-0000000000cc";
  it("적용·정상 요율·정상·부과·감면·이름은 의무 행, 옛 정산 값은 legacyReference 만", async () => {
    const f = makeFakeSupabase({
      store_orders: [{ id: ORDER, order_no: "SO-1", store_id: STORE, order_status: "completed", payment_amount: 500, created_at: "2026-11-02T01:00:00Z" }],
      stores: [{ id: STORE, store_name: "S", owner_user_id: null }],
      store_settlements: [
        { id: "legacy", order_id: ORDER, store_id: STORE, gross_amount: 500, platform_fee_amount: 35, fixed_fee_amount: 0, delivery_income_amount: 0, platform_fee_percent: 7, net_settlement_amount: 465, created_at: "2026-11-02T02:00:00Z" },
      ],
      store_order_items: [],
      store_sale_fee_obligations: [
        {
          id: "ob1",
          order_id: ORDER,
          fee_due_minor: 0,
          fee_paid_minor: 0,
          fee_outstanding_minor: 0,
          original_fee_due_minor: 0,
          standard_fee_minor: 3500,
          relief_minor: 3500,
          relief_id: "r1",
          fee_snapshot: { fee_percent: 7, applied: { fee_percent: 0 }, relief: { id: "r1", name_ko: "오픈 무료", name_en: "Launch free" } },
          status: "relief",
          created_at: "2026-11-02T02:00:00Z",
        },
      ],
      store_economic_point_ledger: [],
      business_cash_ledger: [],
    });
    const chain = await loadOrderMoneyChain(f.sb as never, { orderId: ORDER });
    expect(chain?.financial).toMatchObject({
      feeSource: "obligation",
      feeRateSnapshot: 0,
      normalFeePercent: 7,
      standardFeeMinor: 3500,
      feeChargedMinor: 0,
      reliefMinor: 3500,
      relief: { nameKo: "오픈 무료", nameEn: "Launch free" },
      feeDueMinor: 0,
    });
    expect(chain?.financial.legacyReference?.feeMinor).toBe(3500);
  });

  it("의무 행이 없으면 수수료 0 + 옛 값은 참고 (TS 로 수수료를 만들지 않음)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const f = makeFakeSupabase({
      store_orders: [{ id: ORDER, order_no: "SO-1", store_id: STORE, order_status: "completed", payment_amount: 500 }],
      stores: [{ id: STORE, store_name: "S" }],
      store_settlements: [{ id: "legacy", order_id: ORDER, store_id: STORE, gross_amount: 500, platform_fee_amount: 35, platform_fee_percent: 7 }],
      store_order_items: [],
      store_sale_fee_obligations: [],
      store_economic_point_ledger: [],
      business_cash_ledger: [],
    });
    const chain = await loadOrderMoneyChain(f.sb as never, { orderId: ORDER });
    expect(chain?.financial).toMatchObject({ feeSource: "none", feeDueMinor: 0, feeChargedMinor: null, standardFeeMinor: null });
    expect(chain?.financial.legacyReference).not.toBeNull();
  });
});

describe("S9 — 관리자 정산 상단 카드 「전체 기간」 표기", () => {
  it("문구 키 사용", () => {
    expect(read("components/admin/stores/AdminStoreCommissionLedgerPage.tsx")).toContain(
      'translateBy(lang, "admin_fin_cons_all_time", undefined, "en")'
    );
  });
});
