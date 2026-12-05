/**
 * D5 (디픽 재감사 2026-12-06) — 사장님 재동의 화면 무료일(`resolveStoreOfferFreeUntil`, 매장 1곳)은
 * 전체 매장 규칙(접두어 like · 최대 5000행)을 읽지 않고 그 매장 규칙(`reason = launch_free_store:<id>`)만 읽는다.
 * 어드민 목록(여러 매장)은 접두어 방식 유지. 결과값은 같아야 한다.
 */
import { describe, expect, it } from "vitest";


import { loadLaunchFreeReliefCoverage, resolveStoreOfferFreeUntil } from "@/lib/stores/fee-relief/fee-relief.server";

type Row = { id: string; reason: string; ends_at: string };
type Op = [string, ...unknown[]];

/** 표 행을 실제로 거르는 가짜 Supabase — 호출 체인을 기록 */
function makeSb(rows: Row[], promise: unknown = null) {
  const queries: Op[][] = [];
  return {
    queries,
    rpc: async () => ({ data: promise, error: null }),
    from(table: string) {
      const ops: Op[] = [["from", table]];
      queries.push(ops);
      const filters: Array<(r: Row) => boolean> = [];
      const b = {
        select: (c: string) => (ops.push(["select", c]), b),
        eq: (k: string, v: unknown) => {
          ops.push(["eq", k, v]);
          if (k === "reason") filters.push((r) => r.reason === v);
          return b;
        },
        like: (k: string, v: string) => {
          ops.push(["like", k, v]);
          const p = v.replace(/%$/, "");
          filters.push((r) => r.reason.startsWith(p));
          return b;
        },
        is: (k: string, v: unknown) => (ops.push(["is", k, v]), b),
        gt: (k: string, v: string) => {
          ops.push(["gt", k, v]);
          filters.push((r) => Date.parse(r.ends_at) > Date.parse(v));
          return b;
        },
        limit: (n: number) => (ops.push(["limit", n]), b),
        then: (resolve: (v: unknown) => void) => resolve({ data: rows.filter((r) => filters.every((f) => f(r))), error: null }),
      };
      return b;
    },
  };
}

const NOW = new Date("2026-12-06T00:00:00Z");
const ROWS: Row[] = [
  { id: "r1", reason: "launch_free_store:s1", ends_at: "2027-03-31T16:00:00Z" },
  { id: "r1b", reason: "launch_free_store:s1", ends_at: "2027-01-31T16:00:00Z" },
  { id: "r2", reason: "launch_free_store:s2", ends_at: "2027-05-31T16:00:00Z" },
];

describe("D5 매장 1곳 무료일 — 그 매장 규칙만", () => {
  it("resolveStoreOfferFreeUntil → reason 정확히 일치 1회 · like·limit(5000) 없음", async () => {
    const sb = makeSb(ROWS);
    const r = await resolveStoreOfferFreeUntil(sb as never, { storeId: "s1", overrideFreeUntil: null, signedFreeUntil: null, now: NOW });
    expect(r).toEqual({ ok: true, freeUntil: "2027-03-31" });
    const q = sb.queries.filter((ops) => ops[0]?.[1] === "store_fee_reliefs");
    expect(q).toHaveLength(1);
    expect(q[0]).toContainEqual(["eq", "reason", "launch_free_store:s1"]);
    expect(q[0]!.some((o) => o[0] === "like")).toBe(false);
    expect(q[0]!.some((o) => o[0] === "limit")).toBe(false);
  });

  it("결과값 = 여러 매장 경로로 구한 같은 매장 값 (가장 늦은 끝 · 승인 기준 약속 비교 동일)", async () => {
    const promise = { id: "p", kind: "free", scope: "all", starts_at: "2026-11-01T00:00:00Z", ends_at: "2027-02-28T16:00:00Z", is_launch_promise: true };
    for (const sid of ["s1", "s2", "s3"]) {
      const one = await loadLaunchFreeReliefCoverage(makeSb(ROWS, promise) as never, [{ id: sid, approved: true }], NOW);
      const many = await loadLaunchFreeReliefCoverage(
        makeSb(ROWS, promise) as never,
        [
          { id: sid, approved: true },
          { id: "zz", approved: false },
        ],
        NOW
      );
      expect(one.ok && one.byStore.get(sid)).toEqual(many.ok && many.byStore.get(sid));
    }
  });

  it("어드민 여러 매장 → 접두어 like + limit(5000) 유지", async () => {
    const sb = makeSb(ROWS);
    await loadLaunchFreeReliefCoverage(sb as never, [
      { id: "s1", approved: true },
      { id: "s2", approved: true },
    ], NOW);
    const q = sb.queries.find((ops) => ops[0]?.[1] === "store_fee_reliefs")!;
    expect(q).toContainEqual(["like", "reason", "launch_free_store:%"]);
    expect(q).toContainEqual(["limit", 5000]);
  });
});
