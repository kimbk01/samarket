/**
 * 어드민 마켓 최종 감사 §5 — `/api/admin/trade/reports?counts=0`.
 * 회원 상세 옆 칸처럼 목록만 쓰는 화면은 탭 건수 4 + 위 탭 건수 2 를 세지 않는다 (reports 조회 7 → 1).
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Call = { table: string; head: boolean; filters: Array<[string, string, unknown]>; range?: [number, number] };
const calls: Call[] = [];

function from(table: string) {
  const call: Call = { table, head: false, filters: [] };
  const b: Record<string, unknown> = {};
  const chain =
    (fn: (...a: unknown[]) => void) =>
    (...a: unknown[]) => {
      fn(...a);
      return b;
    };
  const filter = (kind: string) => chain((c, v) => call.filters.push([kind, String(c), v]));
  Object.assign(b, {
    select: chain((_cols, opts) => {
      call.head = Boolean((opts as { head?: boolean } | undefined)?.head);
    }),
    eq: filter("eq"),
    is: filter("is"),
    in: filter("in"),
    gte: filter("gte"),
    lt: filter("lt"),
    not: chain((c, op, v) => call.filters.push(["not", String(c), [op, v]])),
    or: chain((v) => call.filters.push(["or", "", v])),
    order: chain(() => undefined),
    range: chain((f, t) => {
      call.range = [Number(f), Number(t)];
    }),
    then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => {
      calls.push(call);
      return Promise.resolve(
        call.head ? { data: null, error: null, count: 5 } : { data: [{ id: "r1", target_type: "user", target_id: "u1", reporter_id: "u2" }], error: null, count: 1 }
      ).then(ok, err);
    },
  });
  return b;
}
const fakeSb = { from };

vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, userId: "admin-1", sb: fakeSb }),
}));
vi.mock("@/lib/admin-community/member-identity", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadAdminMemberIdentityMap: async () => new Map(),
  formatAdminMemberLabel: () => "회원",
}));

import { GET } from "@/app/api/admin/trade/reports/route";

const USER = "22222222-2222-4222-8222-222222222222";
const req = (params: Record<string, string>) =>
  new NextRequest(`http://localhost/api/admin/trade/reports?${new URLSearchParams(params).toString()}`);

beforeEach(() => {
  calls.length = 0;
});

describe("최종 감사 §5 — 거래 신고 목록 counts=0", () => {
  it("counts=0 → 목록 1번만 · tabCounts·scopeCounts = null", async () => {
    const res = await GET(req({ sellerId: USER, tab: "all", counts: "0" }));
    const j = (await res.json()) as { ok: boolean; total: number; tabCounts: unknown; scopeCounts: unknown; rows: unknown[] };
    expect(j.ok).toBe(true);
    const reportReads = calls.filter((c) => c.table === "admin_trade_reports_v" || c.table === "reports");
    expect(reportReads).toHaveLength(1);
    expect(reportReads[0].head).toBe(false);
    expect(j.total).toBe(1);
    expect(j.rows).toHaveLength(1);
    expect(j.tabCounts).toBeNull();
    expect(j.scopeCounts).toBeNull();
  });

  it("counts 없음(거래 신고 화면) → 예전 그대로 목록 1 + 탭 건수 4 + 위 탭 건수 2", async () => {
    const res = await GET(req({ tab: "open" }));
    const j = (await res.json()) as { tabCounts: Record<string, number>; scopeCounts: Record<string, number> };
    const reportReads = calls.filter((c) => c.table === "reports");
    expect(reportReads).toHaveLength(7);
    expect(reportReads.filter((c) => c.head)).toHaveLength(6);
    expect(j.tabCounts).toEqual({ open: 5, sanctioned: 5, rejected: 5, all: 5 });
    expect(j.scopeCounts).toEqual({ post: 5, user: 5 });
  });
});
