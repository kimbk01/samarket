/**
 * 어드민 감사 8단계 R1 — 자료 정리 예약 작업: 매일 1회 · 기본 시험 실행 · 실행 결과 감사 기록 1건.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const run = vi.fn();
const notify = vi.fn();
const audit = vi.fn(async (..._a: unknown[]) => undefined);
const authorized = { v: true };

vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => ({}) }));
vi.mock("@/lib/security/cron-auth", () => ({ verifyCronRequestAuthorization: () => authorized.v }));
vi.mock("@/lib/security/cron-side-effect-gate", () => ({ rejectCronIfSideEffectsBlocked: () => null }));
vi.mock("@/lib/data-retention/data-retention-run.server", () => ({ runDataRetention: (...a: unknown[]) => run(...a) }));
vi.mock("@/lib/data-retention/backup-overdue-notify.server", () => ({
  notifyOverdueBackups: (...a: unknown[]) => notify(...a),
}));
vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: (...a: unknown[]) => audit(...a) }));

import { GET } from "@/app/api/cron/data-retention/route";

const req = () => new Request("https://x.test/api/cron/data-retention");
const prevFlag = process.env.DATA_RETENTION_DELETE_ENABLED;

beforeEach(() => {
  process.env.CRON_SECRET = "s";
  delete process.env.DATA_RETENTION_DELETE_ENABLED;
  authorized.v = true;
  run.mockReset();
  notify.mockReset();
  audit.mockClear();
  run.mockImplementation(async (input: { deleteEnabled: boolean }) => ({
    dry_run: !input.deleteEnabled,
    delete_enabled: input.deleteEnabled,
    ran_at: "2026-12-04T20:40:00.000Z",
    tables: [{ key: "call_signals", table: "community_messenger_call_signals", eligible: 7250, deleted: 0, capped: false, error: null }],
  }));
  notify.mockResolvedValue({ overdueGroups: 0, notified: 0, error: null });
});
afterEach(() => {
  if (prevFlag === undefined) delete process.env.DATA_RETENTION_DELETE_ENABLED;
  else process.env.DATA_RETENTION_DELETE_ENABLED = prevFlag;
});

describe("data-retention cron", () => {
  it("vercel.json 에 하루 1회 등록 · 켜짐 설정은 vercel.json 에 넣지 않는다", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as {
      crons: { path: string; schedule: string }[];
      env?: Record<string, string>;
    };
    const entry = vercel.crons.filter((c) => c.path === "/api/cron/data-retention");
    expect(entry).toHaveLength(1);
    expect(entry[0]!.schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
    expect(vercel.env?.DATA_RETENTION_DELETE_ENABLED).toBeUndefined();
  });

  it("인증 실패 → 401 · 실행 없음", async () => {
    authorized.v = false;
    expect((await GET(req())).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });

  it("기본 = 시험 실행 · 결과 감사 기록 1건(data_retention.run)", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect((run.mock.calls[0]![0] as { deleteEnabled: boolean }).deleteEnabled).toBe(false);
    expect(audit).toHaveBeenCalledTimes(1);
    const row = audit.mock.calls[0]![1] as { action: string; actor_type: string; after_json: Record<string, unknown> };
    expect(row.action).toBe("data_retention.run");
    expect(row.actor_type).toBe("system");
    expect(row.after_json).toMatchObject({ dry_run: true });
  });

  it("DATA_RETENTION_DELETE_ENABLED=1 일 때만 실제 정리", async () => {
    process.env.DATA_RETENTION_DELETE_ENABLED = "1";
    await GET(req());
    expect((run.mock.calls[0]![0] as { deleteEnabled: boolean }).deleteEnabled).toBe(true);
  });

  it("표 하나라도 오류면 500 (결과는 기록)", async () => {
    run.mockResolvedValueOnce({
      dry_run: true,
      delete_enabled: false,
      ran_at: "x",
      tables: [{ key: "a", table: "a", eligible: null, deleted: 0, capped: false, error: "boom" }],
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await GET(req())).status).toBe(500);
    expect(audit).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});
