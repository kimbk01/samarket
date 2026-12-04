/**
 * 어드민 감사 8단계 재감사 3 — 기록 자동 정리 예약 작업의 하루 Supabase 호출 수 ≤ 예산 (`lib/perf/request-budget.ts`).
 * 실제 정리·백업 알림 코드 + 호출을 세는 가짜 Supabase. 관리자 알림 만들기(받는 사람 확인·쓰기)는 기한 지난 새 묶음이 있을 때만이라 제외.
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { ROUTE_SUPABASE_CALL_BUDGET } from "@/lib/perf/request-budget";
import { DATA_RETENTION_TARGETS } from "@/lib/data-retention/retention-policy";

const calls: string[] = [];
const state = { eligible: 0, backups: [] as unknown[], notified: [] as string[] };
function chain(table: string): Record<string, unknown> {
  let op = "select";
  const b: Record<string, unknown> = {};
  for (const m of ["eq", "in", "lt", "or", "order", "range"]) b[m] = () => b;
  b.select = (_c: string, o?: { head?: boolean }) => ((op = o?.head ? "count" : "select"), b);
  b.delete = () => ((op = "delete"), b);
  b.insert = async () => ({ error: null });
  b.then = (res: (v: unknown) => unknown) => {
    const r =
      op === "count"
        ? { count: state.eligible, error: null }
        : op === "delete"
          ? { count: Math.min(state.eligible, 5000), error: null }
          : table === "audit_logs"
            ? { data: state.notified.map((k) => ({ target_id: k })), error: null }
            : { data: [{ created_at: "2026-01-01T00:00:00Z", archived_at: "2026-01-01T00:00:00Z", id: "x" }], error: null };
    return Promise.resolve(r).then(res);
  };
  return b;
}
const sb = {
  from: (t: string) => (calls.push(`from:${t}`), chain(t)),
  rpc: (n: string) =>
    (calls.push(`rpc:${n}`),
    Promise.resolve({ data: n === "admin_archive_backup_list" ? state.backups : n === "admin_unregistered_backup_tables" ? [] : 0, error: null })),
};
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => sb }));
vi.mock("@/lib/security/cron-auth", () => ({ verifyCronRequestAuthorization: () => true }));
vi.mock("@/lib/security/cron-side-effect-gate", () => ({ rejectCronIfSideEffectsBlocked: () => null }));

import { GET } from "@/app/api/cron/data-retention/route";

const budget = ROUTE_SUPABASE_CALL_BUDGET["/api/cron/data-retention"]!;
const overdue = (schema: string) => ({
  id: schema,
  label: schema,
  source_schema: schema,
  source_table: "t",
  row_count: 1,
  reason: "r",
  created_at: "2026-01-01T00:00:00Z",
  original_created_on: "2026-01-01",
  keep_original_until: "2026-01-31",
  keep_archive_until: "2027-01-01",
  original_dropped_at: null,
  stored_bytes: 1,
  raw_bytes: 1,
});

async function run(env: Record<string, string | undefined>) {
  process.env.CRON_SECRET = "s";
  if (env.DATA_RETENTION_DELETE_ENABLED) process.env.DATA_RETENTION_DELETE_ENABLED = env.DATA_RETENTION_DELETE_ENABLED;
  else delete process.env.DATA_RETENTION_DELETE_ENABLED;
  calls.length = 0;
  const res = await GET(new Request("https://x.test/api/cron/data-retention"));
  delete process.env.DATA_RETENTION_DELETE_ENABLED;
  return res;
}

describe("data-retention cron 하루 호출 예산", () => {
  it("시험 실행 · 기한 지난 백업 없음 = 표마다 1 + 백업 목록 1 + 미등록 대조 1 + 감사 1", async () => {
    state.eligible = 7250;
    state.backups = [];
    await run({});
    expect(calls).toHaveLength(DATA_RETENTION_TARGETS.length + 3);
    expect(calls.length).toBeLessThanOrEqual(budget);
  });

  it("실제 실행 · 모든 표 상한 넘음 · 이미 알림 보낸 백업만 있음 ≤ 예산", async () => {
    state.eligible = 7250;
    state.backups = [overdue("backup_a")];
    state.notified = ["data_backup_overdue:backup_a:2026-01-31"];
    await run({ DATA_RETENTION_DELETE_ENABLED: "1" });
    expect(calls.filter((c) => c === "from:audit_logs").length).toBeGreaterThanOrEqual(2); // 대상 수 + 이미 보낸 키 조회 (+ 실행 기록)
    expect(calls.length).toBeLessThanOrEqual(budget);
  });
});
