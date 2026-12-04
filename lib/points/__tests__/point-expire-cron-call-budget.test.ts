/**
 * 어드민 감사 8단계 재감사 2 — 포인트 자동 만료 예약 작업 Supabase 호출 수 ≤ 예산 4 (`lib/perf/request-budget.ts`).
 * 실제 `point-expire-db` 함수 + 호출을 세는 가짜 Supabase.
 */
import { describe, expect, it, vi } from "vitest";
import { ROUTE_SUPABASE_CALL_BUDGET } from "@/lib/perf/request-budget";

const calls: string[] = [];
function chain(table: string): Record<string, unknown> {
  const b: Record<string, unknown> = {};
  const result = () => {
    if (table === "point_expire_policies")
      return { data: { id: "p1", policy_name: "기본", is_active: true, auto_expire_enabled: true, exclude_entry_types: [] }, error: null };
    if (table === "point_ledger")
      return {
        data: [{ id: "l1", user_id: "u1", amount: 10, entry_type: "grant", expires_at: "2026-01-01T00:00:00Z", created_at: "2025-01-01T00:00:00Z", expired_amount: null }],
        error: null,
      };
    if (table === "profiles") return { data: [{ id: "u1", nickname: "n" }], error: null };
    return { data: null, error: null };
  };
  for (const m of ["select", "eq", "gt", "lte", "not", "is", "order", "limit", "in"]) b[m] = () => b;
  b.maybeSingle = async () => result();
  b.insert = async () => ({ error: null });
  b.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
  return b;
}
const sb = {
  from: (t: string) => (calls.push(`from:${t}`), chain(t)),
  rpc: (n: string) => (
    calls.push(`rpc:${n}`),
    Promise.resolve({
      data: n === "point_ledger_missing_expiry_count" ? 0 : { ok: true, executionIds: [], totalExpired: 0, skippedUsers: 0 },
      error: null,
    })
  ),
};
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => sb }));
vi.mock("@/lib/security/cron-auth", () => ({ verifyCronRequestAuthorization: () => true }));
vi.mock("@/lib/security/cron-side-effect-gate", () => ({ rejectCronIfSideEffectsBlocked: () => null }));

import { GET } from "@/app/api/cron/point-expire/route";

describe("point-expire cron 호출 예산", () => {
  it("시험 실행(기본) 호출 수 ≤ 예산", async () => {
    process.env.CRON_SECRET = "s";
    delete process.env.POINT_EXPIRE_CRON_ENABLED;
    calls.length = 0;
    const res = await GET(new Request("https://x.test/api/cron/point-expire"));
    expect(res.status).toBe(200);
    expect(calls.filter((c) => c === "from:point_expire_policies")).toHaveLength(1);
    expect(calls.length).toBeLessThanOrEqual(ROUTE_SUPABASE_CALL_BUDGET["/api/cron/point-expire"]!);
  });
  it("실제 실행 호출 수 ≤ 예산", async () => {
    process.env.POINT_EXPIRE_CRON_ENABLED = "1";
    calls.length = 0;
    await GET(new Request("https://x.test/api/cron/point-expire"));
    delete process.env.POINT_EXPIRE_CRON_ENABLED;
    expect(calls).toContain("rpc:admin_run_point_expire");
    expect(calls.length).toBeLessThanOrEqual(ROUTE_SUPABASE_CALL_BUDGET["/api/cron/point-expire"]!);
  });
});
