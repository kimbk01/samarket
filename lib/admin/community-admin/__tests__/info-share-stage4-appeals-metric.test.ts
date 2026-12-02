/**
 * 정보 공유 어드민 4단계 재감사 (중간 3) — 지표 `community.appeals_waiting` = 대시보드·이의신청 화면 「판정 대기」와 같은 정의.
 * 실패 재현: 예전 로더는 support_cases OPEN|WAITING_ADMIN 수(판정됐어도 열린 문의 포함)를 셌고 링크는 고객지원 범위판이었다.
 * 지금 = DB 함수 `admin_community_appeals_page` pending 하나 · 링크 `/admin/community/appeals` · 함수 없으면 null(확인 불가).
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";
import { createFakeCommunitySupabase, type FakeRpcCall, type FakeResult } from "./fake-community-supabase";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/admin-action-queue", () => ({ loadAdminActionQueueCounts: async () => null }));

import { loadCommunityMetrics } from "@/lib/admin/metrics/load-community-metrics";

const period = { period: "7d", fromIso: "2026-11-25T16:00:00.000Z", toIso: "2026-12-02T16:00:00.000Z", from: null, to: null };

function sbWith(rpc: (c: FakeRpcCall) => FakeResult) {
  return createFakeCommunitySupabase(() => ({ data: null, error: null, count: 0 }), rpc);
}

describe("community.appeals_waiting — 판정 대기 단일 정의", () => {
  it("DB 함수 pending 값 · support_cases 를 따로 세지 않음 · 링크 = 이의신청 화면", async () => {
    const fake = sbWith((c) =>
      c.fn === "admin_community_appeals_page"
        ? { data: { ok: true, counts: { pending: 3, accepted: 1, rejected: 0, all: 9 }, total: 3, ids: [] }, error: null }
        : { data: null, error: null }
    );
    const snap = await loadCommunityMetrics(fake.sb as never, { period });
    const v = snap.values.get("community.appeals_waiting")!;
    expect(v.value).toBe(3);
    expect(v.href).toBe("/admin/community/appeals");
    expect(fake.rpcCalls.find((c) => c.fn === "admin_community_appeals_page")?.args).toEqual({ p_tab: "pending", p_limit: 1, p_offset: 0 });
    // 고객지원 열린 문의 수는 「고객지원 대기」 1번만 센다 (이의신청용 support_cases 카운트 없음)
    expect(fake.calls.filter((c) => c.table === "support_cases")).toHaveLength(1);
  });

  it("함수 없음(적용 전) → null(확인 불가) · 0 으로 대체하지 않음", async () => {
    const fake = sbWith((c) =>
      c.fn === "admin_community_appeals_page" ? { data: null, error: { code: "PGRST202", message: "Could not find the function" } } : { data: null, error: null }
    );
    const snap = await loadCommunityMetrics(fake.sb as never, { period });
    expect(snap.values.get("community.appeals_waiting")!.value).toBeNull();
    expect(snap.sectionErrors).toContain("appeals_waiting:rpc_missing");
  });
});
