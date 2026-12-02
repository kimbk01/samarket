/**
 * DIPICK 어드민 최종 감사 (2026-12-02) — 주문·수수료 묶음 회귀 고정.
 * docs/audit/dipick-admin-final-audit-2026-12-02.md : T-1·T-2·T-4·T-8·0-4·C-5·N-5·N-7·P-1·E-8·M-2
 */
import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  describeStoreOrderAudit,
  storeOrderAuditCategoryActions,
  STORE_ORDER_AUDIT_KNOWN_ACTIONS,
} from "@/lib/admin/store-orders/admin-store-order-audit-labels";
import {
  adminOrderExceptionReason,
  adminOrderOpsRpcArgs,
  adminOrderSlaReasonLabel,
  parseAdminOrderOpsQuery,
  type AdminOrderOpsRow,
} from "@/lib/admin/store-orders/admin-store-order-ops-contract";
import { loadAdminOrderOpsSummaryAll } from "@/lib/admin/store-orders/load-admin-store-order-ops";
import { feeReliefErrorKey } from "@/lib/stores/fee-relief/fee-relief-contract";
import { adminFeeReliefErrorKey } from "@/components/admin/stores/fee-relief/admin-fee-relief-error";
import { ADMIN_STORE_ORDER_STATUS_LABELS } from "@/lib/admin/status-labels/delivery-status-labels";
import {
  adminStatusLabelText,
} from "@/lib/admin/status-labels/admin-status-label-registry";
import { DELIVERY_STORE_ORDER_STATUS_NAMESPACE } from "@/lib/admin/status-labels/r5-delivery-status-labels";
import { translate } from "@/lib/i18n/messages";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("T-1 · T-2 — 주문 기록 이름표 (주문 대상이지만 store_order.* 가 아닌 기록)", () => {
  it("수수료 환불 승인·거절 = 관리자, 결제 수신 = 시스템 — 「기타 기록」 아님", () => {
    const approve = describeStoreOrderAudit({ action: "store_commission.refund_approve" }, true);
    expect(approve).toMatchObject({ known: true, category: "admin", label: "수수료 환불 승인" });
    expect(describeStoreOrderAudit({ action: "store_commission.refund_reject" }, true).label).toBe("수수료 환불 거절");
    expect(describeStoreOrderAudit({ action: "payment.webhook.generic_failed" }, true)).toMatchObject({ category: "system", label: "결제 수신 실패" });
    expect(describeStoreOrderAudit({ action: "payment.webhook.generic_succeeded" }, false).label).toBe("Payment notice received");
  });
  it("「관리자」 거름이 수수료 환불 기록을 포함하고, 「기타」 거름(알려진 목록 제외)에서는 빠진다", () => {
    expect(storeOrderAuditCategoryActions("admin")).toEqual(
      expect.arrayContaining(["store_commission.refund_approve", "store_commission.refund_reject"])
    );
    expect(storeOrderAuditCategoryActions("system")).toEqual(
      expect.arrayContaining(["payment.webhook.generic_failed", "payment.webhook.generic_succeeded"])
    );
    expect(STORE_ORDER_AUDIT_KNOWN_ACTIONS).toContain("store_commission.refund_approve");
  });
  it("주문 대상(target_type store_order)으로 쓰는 그 외 기록 종류가 코드에 새로 생기면 이름표가 있어야 한다", () => {
    for (const [file, action] of [
      ["app/api/admin/store-commission-ledger/adjustments/route.ts", "store_commission.refund_approve"],
      ["app/api/webhooks/store-order-payment/route.ts", "payment.webhook.generic_failed"],
      ["app/api/webhooks/store-order-payment/route.ts", "payment.webhook.generic_succeeded"],
    ] as const) {
      expect(read(file)).toContain(action);
      expect(describeStoreOrderAudit({ action }, true).known).toBe(true);
    }
  });
});

describe("T-4 — 처리 기한 경고 사유", () => {
  const base = { rider_failure_reported_at: null, needs_admin_attention: false } as unknown as AdminOrderOpsRow;
  it("코드 3종은 운영자 문구, 모르는 코드는 뜻을 짐작하지 않는 일반 문구", () => {
    expect(adminOrderSlaReasonLabel("unassigned_over_10m", true)).toBe("10분 넘게 라이더 없음");
    expect(adminOrderSlaReasonLabel("eta_overdue", true)).toBe("도착 예정 시간 지남");
    expect(adminOrderSlaReasonLabel("delivery_over_60m", false)).toBe("Delivery over 60 min");
    expect(adminOrderSlaReasonLabel("something_new", true)).toBe("기타 기한 경고");
    const text = adminOrderExceptionReason({ ...base, sla_warning_reason: "unassigned_over_10m" }, true);
    expect(text).toContain("10분 넘게 라이더 없음");
    expect(text).not.toContain("unassigned_over_10m");
  });
});

describe("0-4 — 숨김 탭 `open` 은 고른 경우에만 센다", () => {
  it("다른 탭을 볼 때는 p_tab_groups 에 open 이 없다", () => {
    const args = adminOrderOpsRpcArgs(parseAdminOrderOpsQuery("list", new URLSearchParams("tab=all")));
    expect(Object.keys(args.p_tab_groups)).not.toContain("open");
    expect(Object.keys(args.p_tab_groups)).toEqual(expect.arrayContaining(["in_progress", "completed", "cancel", "refund"]));
  });
  it("open 탭을 고르면 그 탭만 더해진다", () => {
    const args = adminOrderOpsRpcArgs(parseAdminOrderOpsQuery("list", new URLSearchParams("tab=open")));
    expect(Object.keys(args.p_tab_groups)).toContain("open");
    expect(args.p_tab).toBe("open");
  });
});

describe("C-5 — 요약 3종 요청 1번, DB 함수 없으면 예전 3번으로", () => {
  it("summary_all 이 있으면 1번만 부른다", async () => {
    const rpc = vi.fn(async (_name: string, _args?: unknown) => ({
      data: { orders: { scope: "orders" }, cancel: { scope: "cancel" }, refund: { scope: "refund" } },
      error: null,
    }));
    const out = await loadAdminOrderOpsSummaryAll({ rpc } as never, { period: "all", fromDay: null, toDay: null, storeId: null });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0]?.[0]).toBe("admin_store_order_ops_summary_all");
    expect(out).toEqual({ ok: true, result: { orders: { scope: "orders" }, cancel: { scope: "cancel" }, refund: { scope: "refund" } } });
  });
  it("함수가 없으면(PGRST202) 예전 함수 3번으로 같은 모양", async () => {
    const rpc = vi.fn(async (name: string, args: { p_scope?: string }) =>
      name === "admin_store_order_ops_summary_all"
        ? { data: null, error: { code: "PGRST202", message: "Could not find the function" } }
        : { data: { scope: args.p_scope }, error: null }
    );
    const out = await loadAdminOrderOpsSummaryAll({ rpc } as never, { period: "all", fromDay: null, toDay: null, storeId: null });
    expect(rpc).toHaveBeenCalledTimes(4);
    expect(out).toEqual({ ok: true, result: { orders: { scope: "orders" }, cancel: { scope: "cancel" }, refund: { scope: "refund" } } });
  });
  it("다른 DB 오류는 3번 호출로 숨기지 않고 실패", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }));
    const out = await loadAdminOrderOpsSummaryAll({ rpc } as never, { period: "all", fromDay: null, toDay: null, storeId: null });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(out.ok).toBe(false);
  });
  it("마이그레이션: 화면 줄만 계산·주문 생성 기간 먼저·색인·되돌리기 파일", () => {
    const sql = read("supabase/migrations/20271203100000_dipick_final_order_ops_perf.sql");
    expect(sql).toContain("admin_store_order_ops_facts(ARRAY(SELECT id FROM page))");
    expect(sql).not.toContain("admin_store_order_ops_facts(ARRAY(SELECT id FROM scoped))");
    expect(sql).toMatch(/pr\.basis <> 'created'\s+OR \(\(p_from IS NULL OR o\.created_at >= p_from\)/);
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.admin_store_order_ops_summary_all(");
    for (const idx of [
      "idx_store_orders_order_no_trgm",
      "idx_profiles_nickname_trgm",
      "idx_profiles_username_trgm",
      "idx_store_orders_needs_admin_attention",
    ]) {
      expect(sql).toContain(idx);
      expect(read("supabase/rollback/20271203100000_dipick_final_order_ops_perf_rollback.sql")).toContain(`DROP INDEX IF EXISTS public.${idx}`);
    }
  });
});

describe("T-8 — 감면 오류: 모르는 코드·연결 오류는 「잘못된 입력」 이 아니다", () => {
  it("서버·연결·기간 코드는 각자 문구, 모르는 코드는 일반 실패", () => {
    expect(adminFeeReliefErrorKey("invalid_input")).toBe("fee_relief_err_invalid_input");
    expect(adminFeeReliefErrorKey("super_admin_only")).toBe("fee_relief_err_forbidden");
    expect(adminFeeReliefErrorKey("server_error")).toBe("admin_dfa_relief_err_server");
    expect(adminFeeReliefErrorKey("network_error")).toBe("admin_dfa_relief_err_network");
    expect(adminFeeReliefErrorKey("network")).toBe("admin_dfa_relief_err_network");
    expect(adminFeeReliefErrorKey("invalid_period")).toBe("admin_dfa_relief_err_invalid_period");
    expect(adminFeeReliefErrorKey("load_failed")).toBe("admin_dfa_relief_err_load_failed");
    expect(adminFeeReliefErrorKey("supabase_unconfigured")).toBe("admin_dfa_relief_err_server");
    expect(adminFeeReliefErrorKey("http_502")).toBe("admin_dfa_relief_err_failed");
    expect(adminFeeReliefErrorKey("random_db_text")).toBe("admin_dfa_relief_err_failed");
    // 계약(회원 묶음 공용)은 감면 코드만 — 모르는 값은 null (예전: 「잘못된 입력」)
    expect(feeReliefErrorKey("random_db_text")).toBeNull();
  });
  it("만들기 시트·상세의 연결 실패는 network 코드", () => {
    const sheet = read("components/admin/stores/fee-relief/AdminFeeReliefCreateSheet.tsx");
    expect(sheet).not.toMatch(/catch \{\s*setSubmitError\("invalid_input"\)/);
    expect(sheet).toContain('setSubmitError("network_error")');
    expect(read("components/admin/stores/fee-relief/AdminFeeReliefDetail.tsx")).not.toMatch(/catch \{\s*setActionError\(\{ code: "invalid_input" \}\)/);
  });
  it("진행 중 거름은 서버(DB)에서 · 칩은 주소와 같이 움직인다", () => {
    expect(read("lib/stores/fee-relief/fee-relief.server.ts")).toMatch(/is\("cancelled_at", null\)\.lte\("starts_at", nowIso\)\.gt\("ends_at", nowIso\)/);
    const tab = read("components/admin/stores/fee-relief/AdminFeeReliefTab.tsx");
    expect(tab).toContain('searchParams?.get("status") === "active"');
    expect(tab).toContain("router.replace(");
    expect(tab).not.toContain("useState<\"all\" | \"active\">(initialStatusFilter)");
  });
});

describe("N-5 — 주문 상태 이름·색 한 곳", () => {
  it("두 레지스트리가 같은 이름을 쓴다", () => {
    for (const [status, def] of Object.entries(ADMIN_STORE_ORDER_STATUS_LABELS)) {
      expect(adminStatusLabelText(DELIVERY_STORE_ORDER_STATUS_NAMESPACE, status, true)).toBe(def.ko);
    }
    expect(read("lib/admin/status-labels/r5-delivery-status-labels.ts")).not.toContain("STORE_ORDER_TONES");
  });
});

describe("N-7 · P-1 · E-8 · M-2 — 연결·권한·오류 처리", () => {
  it("주문 이력 → 수수료 장부 링크는 정산 줄 번호를 넘긴다 (open=1 아님)", () => {
    const src = read("components/admin/delivery-orders/AdminStoreOrderHistoryPanel.tsx");
    expect(src).not.toContain("&open=1");
    expect(src).toContain("obligationId");
  });
  it("배달 상세 GET = business 권한", () => {
    const src = read("app/api/admin/store-orders/[orderId]/delivery/route.ts");
    expect(src).not.toContain("requireAdminApiUser");
    expect(src.match(/requireAdminPermission\("business"\)/g)?.length).toBeGreaterThanOrEqual(2);
  });
  it("주문 이력 DB 오류 = 500 load_failed (404 주문 없음 아님)", () => {
    const src = read("app/api/admin/store-orders/[orderId]/history/route.ts");
    expect(src).not.toContain("if (oErr || !order)");
    expect(src).toContain("deliveryRes.error");
  });
  it("CSV: 잘리면 안내 줄, 화면은 받아서 확인 후 저장", () => {
    const route = read("app/api/admin/store-orders/export/route.ts");
    expect(route).toContain("truncationLine(sp)");
    expect(route).toContain('"requested_by"');
    const screen = read("components/admin/store-orders/AdminOrderOpsScreen.tsx");
    expect(screen).not.toMatch(/<a href=\{exportHref\}[^>]*download/);
    expect(screen).toContain("onExport");
  });
  it("문구는 ko·en 둘 다", () => {
    expect(translate("ko", "admin_dfa_export_truncated", { n: "20,000" })).toContain("20,000");
    expect(translate("en", "admin_dfa_check_mismatch", { n: 2 })).toContain("2");
  });
});
