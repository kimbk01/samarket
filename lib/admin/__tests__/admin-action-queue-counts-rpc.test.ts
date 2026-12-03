import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 쓰는 코드를 실행한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildAdminActionQueueCountsRpcParams,
  loadAdminActionQueueCounts,
} from "@/lib/admin/admin-action-queue";

/**
 * 관리자 종 1회 조회 — `admin_action_queue_counts` 결과가 표별 조회와 같은 결과 모양이 되고,
 * 칸별 null 은 그 칸만 「확인 불가」, RPC 실패 시 기존 표별 조회로 간다.
 */
function legacyClient(counts: Record<string, number>, calls: string[]) {
  const chain = (table: string) => {
    const c: Record<string, unknown> = {};
    const done = () => {
      calls.push(table);
      return Promise.resolve({ count: counts[table] ?? 0, error: null, data: [] });
    };
    for (const m of ["select", "eq", "in", "or", "gte", "limit", "is", "neq", "not"]) {
      c[m] = () => c;
    }
    (c as { then: unknown }).then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => done().then(res, rej);
    return c;
  };
  return { from: (t: string) => chain(t) };
}

describe("admin action queue counts via RPC", () => {
  it("RPC 1회로 같은 결과 모양 · 표별 조회 0", async () => {
    const calls: string[] = [];
    const rpc = vi.fn(async () => ({
      data: {
        store_charges: 0, cash_charges: 2, user_charges: 1, reports: 3, store_reports: 0, delivery_alerts: 0,
        feed_ad_rows: [], trade_promo_pending: 0, store_inquiry_open: 0, support_actionable: 1,
        community_reports: 0, store_applications: 4, delivery_ad_ops: 3, meeting_reports: 9, orders_attention: 5,
        settlements_actionable: 0, coin_withdrawals: 0, platform_popup_pending: 0, partner_pending: 0,
        messenger_actionable: null, event_owner_requests: 2, trade_user_reports: 1,
      },
      error: null,
    }));
    const sb = { ...legacyClient({}, calls), rpc } as unknown as SupabaseClient<any>;
    const r = await loadAdminActionQueueCounts({ storesSb: sb, notesSb: sb });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
    const byKey = Object.fromEntries(r.categories.map((c) => [c.key, c]));
    expect(byKey.cash_charges).toMatchObject({ status: "ok", count: 2 });
    expect(byKey.orders_attention).toMatchObject({ status: "ok", count: 5 });
    expect(byKey.reports).toMatchObject({ status: "ok", count: 3 });
    // 감사 3단계 재감사: 거래 회원 신고 = 같은 RPC 의 새 칸 · 옛 종 형태 거래 신고 = 거래글 + 회원 (합계가 줄지 않게)
    expect(byKey.trade_user_reports).toMatchObject({ status: "ok", count: 1 });
    expect(r.by_category.trade_reports).toBe(4);
    expect(r.by_category.global_reports).toBe(4);
    expect(byKey.messenger_actionable).toMatchObject({ status: "unavailable", count: null });
    // 감사 v3 6-1: 사장님 이벤트 신청은 같은 RPC 1회의 새 칸 (호출 수 그대로)
    expect(byKey.event_owner_requests).toMatchObject({ status: "ok", count: 2 });
    expect(r.event_owner_requests).toBe(2);
    // meeting_reports still returned by the DB function is ignored
    expect(byKey).not.toHaveProperty("meeting_reports");
    expect(r.by_category).not.toHaveProperty("meeting_reports");
  });

  it("예전 DB 함수(trade_user_reports 키 없음) → 거래글·회원 신고 2칸만 표별 조회로 다시 센다", async () => {
    const calls: string[] = [];
    const rpc = vi.fn(async () => ({
      data: {
        store_charges: 0, cash_charges: 0, user_charges: 0, reports: 9, store_reports: 0, delivery_alerts: 0,
        feed_ad_rows: [], trade_promo_pending: 0, store_inquiry_open: 0, support_actionable: 0,
        community_reports: 0, store_applications: 0, delivery_ad_ops: 0, orders_attention: 0,
        settlements_actionable: 0, coin_withdrawals: 0, platform_popup_pending: 0, partner_pending: 0,
        messenger_actionable: 0, event_owner_requests: 0,
      },
      error: null,
    }));
    const sb = { ...legacyClient({ reports: 2 }, calls), rpc } as unknown as SupabaseClient<any>;
    const r = await loadAdminActionQueueCounts({ storesSb: sb, notesSb: sb });
    expect(calls).toEqual(["reports", "reports"]);
    const byKey = Object.fromEntries(r.categories.map((c) => [c.key, c]));
    // 예전 함수의 reports(9, 회원 포함)는 쓰지 않는다
    expect(byKey.reports).toMatchObject({ status: "ok", count: 2 });
    expect(byKey.trade_user_reports).toMatchObject({ status: "ok", count: 2 });
  });

  it("RPC 실패 → 기존 표별 조회", async () => {
    const calls: string[] = [];
    const rpc = vi.fn(async () => ({ data: null, error: { message: "boom" } }));
    const sb = { ...legacyClient({ reports: 3 }, calls), rpc } as unknown as SupabaseClient<any>;
    const r = await loadAdminActionQueueCounts({ storesSb: sb, notesSb: sb });
    // 표별 조회 + 배달 광고·팝업 = 승인 대기 원장 함수(rpc) 1번 (감사 v3 6-1 · DB 20271202170000)
    expect(calls.length).toBeGreaterThanOrEqual(18);
    expect(calls).toContain("platform_event_owner_requests");
    expect(calls).not.toContain("platform_popup_owner_requests");
    const rpcNames = rpc.mock.calls.map((c) => (c as unknown[])[0]);
    expect(rpcNames.filter((n) => n === "admin_ads_ledger_rows")).toHaveLength(1);
    expect(rpcNames).not.toContain("admin_delivery_ad_campaign_index");
    const byKey = Object.fromEntries(r.categories.map((c) => [c.key, c]));
    expect(byKey.reports).toMatchObject({ status: "ok", count: 3 });
  });

  it("RPC 호출이 예외를 던져도 기존 표별 조회", async () => {
    const calls: string[] = [];
    const rpc = vi.fn(async () => {
      throw new Error("network");
    });
    const sb = { ...legacyClient({ reports: 2 }, calls), rpc } as unknown as SupabaseClient<any>;
    const r = await loadAdminActionQueueCounts({ storesSb: sb, notesSb: sb });
    expect(calls.length).toBeGreaterThanOrEqual(18);
    expect(Object.fromEntries(r.categories.map((c) => [c.key, c])).delivery_ad_ops?.status).toBe("unavailable");
    expect(Object.fromEntries(r.categories.map((c) => [c.key, c])).reports).toMatchObject({ status: "ok", count: 2 });
  });

  it("조건값은 TS 상수에서 만든다", () => {
    const p = buildAdminActionQueueCountsRpcParams(new Date("2026-11-01T00:00:00Z"));
    expect(p.support_statuses).toEqual(["OPEN", "WAITING_ADMIN"]);
    // legacy meeting feature removed (2026-11-12): DB arg still exists but TS no longer sends it
    expect(p).not.toHaveProperty("meeting_report_statuses");
    expect(p.feed_ad_scan_limit).toBe(2000);
    expect(typeof p.order_active_from).toBe("string");
  });
});
