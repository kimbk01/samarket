/**
 * 어드민 감사 8단계 PT2 (결정 6) — 포인트 자동 만료 예약 작업.
 * 매일 08:10 PHT(00:10 UTC — 만료 함수 기준 시각 00:00 UTC 뒤) · 어드민 「만료 실행」과 같은 함수 · POINT_EXPIRE_CRON_ENABLED=1 과 정책 auto_expire_enabled 둘 다 켜져야 실행.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getPolicy = vi.fn();
const simulate = vi.fn();
const runExpire = vi.fn();
const countMissing = vi.fn();
const audit = vi.fn(async (..._a: unknown[]) => undefined);
const authorized = { v: true };

vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => ({}) }));
vi.mock("@/lib/security/cron-auth", () => ({ verifyCronRequestAuthorization: () => authorized.v }));
vi.mock("@/lib/security/cron-side-effect-gate", () => ({ rejectCronIfSideEffectsBlocked: () => null }));
vi.mock("@/lib/points/point-expire-db", () => ({
  getActivePointExpirePolicyDb: (...a: unknown[]) => getPolicy(...a),
  simulatePointExpireDb: (...a: unknown[]) => simulate(...a),
  runPointExpireDb: (...a: unknown[]) => runExpire(...a),
  countPointLedgerMissingExpiry: (...a: unknown[]) => countMissing(...a),
}));
vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: (...a: unknown[]) => audit(...a) }));

import { GET } from "@/app/api/cron/point-expire/route";

const req = () => new Request("https://x.test/api/cron/point-expire");
const prev = process.env.POINT_EXPIRE_CRON_ENABLED;

beforeEach(() => {
  process.env.CRON_SECRET = "s";
  delete process.env.POINT_EXPIRE_CRON_ENABLED;
  authorized.v = true;
  getPolicy.mockReset().mockResolvedValue({ id: "p1", policyName: "기본", autoExpireEnabled: true, isActive: true });
  simulate.mockReset().mockResolvedValue({
    asOfDate: "2026-12-05",
    policyId: "p1",
    policyName: "기본",
    items: [{ userId: "u1", amount: 30 }, { userId: "u1", amount: 20 }, { userId: "u2", amount: 5 }],
    totalByUser: { u1: { total: 50, nickname: "" }, u2: { total: 5, nickname: "" } },
  });
  runExpire.mockReset().mockResolvedValue({ ok: true, executionIds: ["e1"], totalExpired: 55, skippedUsers: 0 });
  countMissing.mockReset().mockResolvedValue(0);
  audit.mockClear();
});
afterEach(() => {
  if (prev === undefined) delete process.env.POINT_EXPIRE_CRON_ENABLED;
  else process.env.POINT_EXPIRE_CRON_ENABLED = prev;
});

describe("point-expire cron", () => {
  it("vercel.json 매일 00:10 UTC(= 08:10 PHT) · 켜짐 설정은 vercel.json 에 넣지 않는다", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as {
      crons: { path: string; schedule: string }[];
      env?: Record<string, string>;
    };
    const entry = vercel.crons.filter((c) => c.path === "/api/cron/point-expire");
    expect(entry).toHaveLength(1);
    expect(entry[0]!.schedule).toBe("10 0 * * *");
    expect(vercel.env?.POINT_EXPIRE_CRON_ENABLED).toBeUndefined();
  });

  it("실행 시각(UTC)이 기준일(마닐라 오늘) 00:00 UTC 이후 — 만료 시각 전 적립분이 일찍 빠지지 않음", async () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as {
      crons: { path: string; schedule: string }[];
    };
    const [min, hour] = vercel.crons.find((c) => c.path === "/api/cron/point-expire")!.schedule.split(" ").map(Number) as [number, number];
    const { manilaDateKey } = await import("@/lib/admin/metrics/manila-period");
    for (const day of ["2026-12-05", "2027-03-01"]) {
      const runAtMs = Date.parse(`${day}T00:00:00Z`) + (hour * 60 + min) * 60_000;
      const asOfDate = manilaDateKey(new Date(runAtMs).toISOString())!;
      const fnCutoffMs = Date.parse(`${asOfDate}T00:00:00Z`); // admin_run_point_expire: v_run_time = 기준일 00:00 UTC
      expect(runAtMs).toBeGreaterThanOrEqual(fnCutoffMs);
    }
  });

  it("인증 실패 → 401 · DB 안 부름", async () => {
    authorized.v = false;
    expect((await GET(req())).status).toBe(401);
    expect(getPolicy).not.toHaveBeenCalled();
    expect(runExpire).not.toHaveBeenCalled();
  });

  it("켜짐 설정 없음 → 만료 실행 안 함, 대상 수만 세서 감사 기록", async () => {
    const res = await GET(req());
    const body = (await res.json()) as Record<string, unknown>;
    expect(res.status).toBe(200);
    expect(runExpire).not.toHaveBeenCalled();
    expect(body).toMatchObject({ dry_run: true, candidate_entries: 3, candidate_users: 2, candidate_points: 55 });
    const row = audit.mock.calls[0]![1] as { action: string; after_json: Record<string, unknown> };
    expect(row.action).toBe("point_expire.cron");
    expect(row.after_json).toMatchObject({ dry_run: true, env_enabled: false, policy_auto_expire_enabled: true });
  });

  it("시험 실행은 이미 읽은 정책을 넘겨 정책을 다시 읽지 않는다", async () => {
    await GET(req());
    expect(getPolicy).toHaveBeenCalledTimes(1);
    expect((simulate.mock.calls[0] as unknown[])[2]).toMatchObject({ id: "p1" });
  });

  it("켜짐 설정이 있어도 정책 자동 만료가 꺼져 있으면 실행 안 함", async () => {
    process.env.POINT_EXPIRE_CRON_ENABLED = "1";
    getPolicy.mockResolvedValueOnce({ id: "p1", policyName: "기본", autoExpireEnabled: false, isActive: true });
    const body = (await (await GET(req())).json()) as Record<string, unknown>;
    expect(runExpire).not.toHaveBeenCalled();
    expect(body).toMatchObject({ dry_run: true, skipped_reason: "policy_auto_expire_off" });
  });

  it("둘 다 켜짐 → 어드민 「만료 실행」과 같은 함수(시스템 실행자 · 마닐라 오늘)", async () => {
    process.env.POINT_EXPIRE_CRON_ENABLED = "1";
    const body = (await (await GET(req())).json()) as Record<string, unknown>;
    expect(runExpire).toHaveBeenCalledTimes(1);
    const [, asOfDate, actor] = runExpire.mock.calls[0] as [unknown, string, { id: string | null }];
    expect(asOfDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(actor.id).toBeNull();
    expect(body).toMatchObject({ dry_run: false, total_expired: 55 });
  });

  it("실행 함수 실패 → 500 · 감사 기록", async () => {
    process.env.POINT_EXPIRE_CRON_ENABLED = "1";
    runExpire.mockResolvedValueOnce({ ok: false, error: "rpc_failed" });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await GET(req())).status).toBe(500);
    expect(audit).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });

  it("재감사 v2 §2-2: 감사 기록에 「만료일 없는 적립 수」 — 0 이면 정상", async () => {
    process.env.POINT_EXPIRE_CRON_ENABLED = "1";
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(countMissing).toHaveBeenCalledTimes(1);
    const row = audit.mock.calls[0]![1] as { after_json: Record<string, unknown> };
    expect(row.after_json).toMatchObject({ missing_expires_at: 0 });
  });

  it("재감사 v2 §2-2: 만료일 없는 적립이 있으면 실행은 하되 실패(500)로 기록", async () => {
    process.env.POINT_EXPIRE_CRON_ENABLED = "1";
    countMissing.mockResolvedValueOnce(3);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(req());
    const body = (await res.json()) as Record<string, unknown>;
    expect(res.status).toBe(500);
    expect(runExpire).toHaveBeenCalledTimes(1);
    expect(body).toMatchObject({ ok: false, missing_expires_at: 3, error: "missing_expires_at" });
    const row = audit.mock.calls[0]![1] as { after_json: Record<string, unknown> };
    expect(row.after_json).toMatchObject({ missing_expires_at: 3, error: "missing_expires_at" });
    err.mockRestore();
  });

  it("재감사 v2 §2-2: 시험 실행에서도 만료일 없는 적립 수를 남기고, 못 세면 실패", async () => {
    countMissing.mockResolvedValueOnce(null);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(req());
    expect(res.status).toBe(500);
    const row = audit.mock.calls[0]![1] as { after_json: Record<string, unknown> };
    expect(row.after_json).toMatchObject({ dry_run: true, missing_expires_at: null, error: "missing_expires_at_count_failed" });
    err.mockRestore();
  });

  it("시험 실행은 회원 이름을 읽지 않는다(호출 예산 — 감사 기록에는 수만 남김)", async () => {
    await GET(req());
    expect((simulate.mock.calls[0] as unknown[])[3]).toMatchObject({ withNicknames: false });
  });
});
