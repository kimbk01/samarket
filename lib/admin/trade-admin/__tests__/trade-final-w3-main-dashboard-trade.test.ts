/**
 * 어드민 마켓 최종 감사 §5 — 메인 대시보드(`/api/admin/dashboard/overview`) 마켓 부분 = Supabase 5번.
 * 사전 조회 = 주제 1번 (탈퇴 회원 판정용 거래글 전체 읽기·profiles 확인 없음 — B1 계산 열로 옮김) + 지표 4개.
 * 판매완료 노출 기간은 이 클라이언트를 쓰지 않는다(설정 공유 캐시) — 여기서는 고정값으로 막는다.
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/trade/marketplace/sold-visible-window.server", () => ({
  resolveTradeSoldVisibleWindow: async () => ({ days: 30, sinceIso: "2026-10-01T00:00:00.000Z", soldAtReady: true }),
}));

import { createAdminDashboardSources } from "@/lib/admin/metrics/load-admin-dashboard-sources";
import { resolveAdminDashboardPeriod } from "@/lib/admin/metrics/dashboard-period";

type Call = { table: string; cols: string; head: boolean; range?: [number, number] };
const calls: Call[] = [];

function from(table: string) {
  const call: Call = { table, cols: "", head: false };
  const b: Record<string, unknown> = { url: new URL("http://x/rest/v1/" + table) };
  const chain =
    (fn: (...a: unknown[]) => void = () => undefined) =>
    (...a: unknown[]) => {
      fn(...a);
      return b;
    };
  Object.assign(b, {
    select: chain((cols, opts) => {
      call.cols = String(cols ?? "*");
      call.head = Boolean((opts as { head?: boolean } | undefined)?.head);
    }),
    eq: chain(),
    neq: chain(),
    is: chain(),
    in: chain(),
    gt: chain(),
    gte: chain(),
    lt: chain(),
    lte: chain(),
    not: chain(),
    or: chain(),
    order: chain(),
    limit: chain(),
    range: chain((f, t) => {
      call.range = [Number(f), Number(t)];
    }),
    then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => {
      calls.push(call);
      const res =
        table === "categories"
          ? { data: [{ id: "c1", is_active: true }], error: null }
          : table === "posts" && !call.head
            ? { data: [{ id: "p1", user_id: "u1" }], error: null }
            : { data: null, error: null, count: 4 };
      return Promise.resolve(res).then(ok, err);
    },
  });
  return b;
}
const fakeSb = { from, rpc: async () => ({ data: null, error: null }) };

const NOW = new Date("2026-12-02T09:27:00Z");

describe("최종 감사 §5 — 메인 대시보드 마켓 부분 호출 수", () => {
  it("Supabase 5번 = 주제 1 + 판매중·거래완료·관리자 숨김·거래 신고 대기 4 · 거래글 행 읽기·profiles 없음", async () => {
    const sources = createAdminDashboardSources({
      sb: fakeSb as never,
      storesSb: null,
      notesSb: null,
      scope: { isSuperAdmin: true, permissions: [] },
      range: resolveAdminDashboardPeriod("today", NOW),
      now: NOW,
    });
    const map = await sources.metrics("trade");
    expect(calls).toHaveLength(5);
    expect(calls.filter((c) => c.table === "categories")).toHaveLength(1);
    expect(calls.filter((c) => c.head)).toHaveLength(4);
    expect(calls.some((c) => c.table === "profiles")).toBe(false);
    expect(calls.some((c) => c.table === "posts" && !c.head)).toBe(false);
    for (const id of ["trade.posts.selling", "trade.posts.sold", "trade.posts.admin_hidden", "trade.reports_open"]) {
      expect(map.get(id)?.value).toBe(4);
    }
  });
});
