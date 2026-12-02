/**
 * 최종 감사 §5 — 메인 대시보드 마켓 부분은 판매완료 노출 기간을 읽지 않는다.
 * 판매중·거래완료·관리자 숨김 탭은 `soldVisibleSinceIso` 를 쓰지 않는다 → loadTradePostsContext(sb, { soldWindow: false }).
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";

const soldWindowCalls = vi.fn(async () => ({ days: 30, sinceIso: "2026-10-01T00:00:00.000Z", soldAtReady: true }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/trade/marketplace/sold-visible-window.server", () => ({
  resolveTradeSoldVisibleWindow: () => soldWindowCalls(),
}));

import { createAdminDashboardSources } from "@/lib/admin/metrics/load-admin-dashboard-sources";
import { resolveAdminDashboardPeriod } from "@/lib/admin/metrics/dashboard-period";
import { loadTradePostsContext } from "@/lib/admin/trade-admin/trade-posts-query";

function from(table: string) {
  const b: Record<string, unknown> = { url: new URL("http://x/rest/v1/" + table) };
  const self = () => b;
  let head = false;
  Object.assign(b, {
    select: (_c: unknown, opts?: { head?: boolean }) => {
      head = Boolean(opts?.head);
      return b;
    },
    eq: self, neq: self, is: self, in: self, gt: self, gte: self, lt: self, lte: self, not: self, or: self, order: self, limit: self, range: self,
    then: (ok: (v: unknown) => unknown) =>
      Promise.resolve(
        table === "categories" ? { data: [{ id: "c1", is_active: true }], error: null } : { data: null, error: null, count: head ? 2 : 0 }
      ).then(ok),
  });
  return b;
}
const fakeSb = { from, rpc: async () => ({ data: null, error: null }) };
const NOW = new Date("2026-12-02T09:27:00Z");

beforeEach(() => soldWindowCalls.mockClear());

describe("메인 대시보드 마켓 — 판매완료 노출 기간 읽지 않음", () => {
  it("trade 지표 계산 중 resolveTradeSoldVisibleWindow 0번", async () => {
    const sources = createAdminDashboardSources({
      sb: fakeSb as never,
      storesSb: null,
      notesSb: null,
      scope: { isSuperAdmin: true, permissions: [] },
      range: resolveAdminDashboardPeriod("today", NOW),
      now: NOW,
    });
    const map = await sources.metrics("trade");
    expect(map.get("trade.posts.selling")?.value).toBe(2);
    expect(soldWindowCalls).not.toHaveBeenCalled();
  });
  it("기본(게시물 목록)은 그대로 읽는다 · soldWindow:false 면 읽지 않고 null", async () => {
    const a = await loadTradePostsContext(fakeSb as never);
    expect(soldWindowCalls).toHaveBeenCalledTimes(1);
    expect(a.ok && a.ctx.soldVisibleSinceIso).toBe("2026-10-01T00:00:00.000Z");
    const b = await loadTradePostsContext(fakeSb as never, { soldWindow: false });
    expect(soldWindowCalls).toHaveBeenCalledTimes(1);
    expect(b.ok && b.ctx.soldVisibleSinceIso).toBeNull();
  });
});
