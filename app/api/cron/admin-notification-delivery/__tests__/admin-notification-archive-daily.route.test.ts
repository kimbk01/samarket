/**
 * 어드민 재감사 v2 §2-10 — 관리자 알림 90일 보관 이동: 5분마다(하루 288회) → 하루 1회(UTC 20:00~20:04 시작 실행) ·
 * p_limit 전달 · 감사 기록 1건. 환경변수 ADMIN_NOTIFICATION_ARCHIVE_ENABLED 가 꺼져 있으면 그대로 안 돈다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shouldRunAdminNotificationArchive } from "@/lib/admin/notifications/admin-notification-archive-schedule";

const rpc = vi.fn(async (name: string, _args?: Record<string, unknown>) => ({ data: name === "admin_notifications_archive_expired" ? 1000 : null, error: null }));
const audit = vi.fn(async (..._a: unknown[]) => undefined);

vi.mock("@/lib/security/cron-auth", () => ({ verifyCronRequestAuthorization: () => true }));
vi.mock("@/lib/security/cron-side-effect-gate", () => ({ rejectCronIfSideEffectsBlocked: () => null }));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => ({ rpc }) }));
vi.mock("@/lib/admin/notifications/admin-notification-cron-tick", () => ({
  runAdminNotificationCronTick: async () => ({ settlement: null, settlementError: null, prefetched: null }),
}));
vi.mock("@/lib/admin/notifications/admin-notification-service", () => ({
  runAdminNotificationDeliveryWorker: async () => ({ errors: [] as string[] }),
  purgeDeliveredSupportOutbox: async () => ({ ok: true, deleted: 0 }),
}));
vi.mock("@/lib/support/support-case-service", () => ({
  shouldRunSupportAutoClose: () => false,
  autoCloseStaleAnsweredSupportCases: async () => ({ ok: true, closed: 0 }),
}));
vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: (...a: unknown[]) => audit(...a) }));

import { GET } from "@/app/api/cron/admin-notification-delivery/route";

const archiveCalls = () => rpc.mock.calls.filter((c) => c[0] === "admin_notifications_archive_expired");

beforeEach(() => {
  process.env.CRON_SECRET = "s";
  process.env.ADMIN_NOTIFICATION_ARCHIVE_ENABLED = " 1 ";
  rpc.mockClear();
  audit.mockClear();
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.ADMIN_NOTIFICATION_ARCHIVE_ENABLED;
});

describe("관리자 알림 보관 이동 하루 1회 (§2-10)", () => {
  it("판정: UTC 20시 0~4분 시작만", () => {
    expect(shouldRunAdminNotificationArchive(new Date(Date.UTC(2026, 11, 4, 20, 0, 0)))).toBe(true);
    expect(shouldRunAdminNotificationArchive(new Date(Date.UTC(2026, 11, 4, 20, 4, 59)))).toBe(true);
    expect(shouldRunAdminNotificationArchive(new Date(Date.UTC(2026, 11, 4, 20, 5, 0)))).toBe(false);
    expect(shouldRunAdminNotificationArchive(new Date(Date.UTC(2026, 11, 4, 3, 0, 0)))).toBe(false);
    // 5분 간격 실행 288회 중 정확히 1회
    let n = 0;
    for (let m = 0; m < 24 * 60; m += 5) if (shouldRunAdminNotificationArchive(new Date(Date.UTC(2026, 11, 4, 0, m, 0)))) n++;
    expect(n).toBe(1);
  });

  it("하루 1회 실행 시각이 아니면 켜져 있어도 부르지 않는다", async () => {
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 4, 3, 10, 0)));
    await GET(new Request("http://x/api/cron/admin-notification-delivery"));
    expect(archiveCalls()).toHaveLength(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("실행 시각이면 p_limit 과 함께 1번 부르고 감사 기록 1건(상한에 닿으면 hit_limit)", async () => {
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 4, 20, 2, 0)));
    const res = await GET(new Request("http://x/api/cron/admin-notification-delivery"));
    expect(res.status).toBe(200);
    expect(archiveCalls()).toHaveLength(1);
    expect(archiveCalls()[0]![1]).toEqual({ p_days: 90, p_limit: 1000 });
    expect(audit).toHaveBeenCalledTimes(1);
    const row = audit.mock.calls[0]![1] as { action: string; after_json: Record<string, unknown> };
    expect(row.action).toBe("admin_notifications.archive");
    expect(row.after_json).toMatchObject({ archived: 1000, limit: 1000, hit_limit: true, error: null });
  });

  it("환경변수가 꺼져 있으면 실행 시각이어도 부르지 않는다", async () => {
    delete process.env.ADMIN_NOTIFICATION_ARCHIVE_ENABLED;
    vi.setSystemTime(new Date(Date.UTC(2026, 11, 4, 20, 2, 0)));
    await GET(new Request("http://x/api/cron/admin-notification-delivery"));
    expect(archiveCalls()).toHaveLength(0);
  });

  it("DB 함수 최신 정의: LIMIT 인자·id 부분 조회·서비스 역할만", () => {
    const mig = readFileSync(join(process.cwd(), "supabase/migrations/20271204203000_admin_notifications_archive_limit.sql"), "utf8");
    expect(mig).toContain("drop function if exists public.admin_notifications_archive_expired(integer);");
    expect(mig).toMatch(/admin_notifications_archive_expired\(p_days integer default 90, p_limit integer default 1000\)/);
    expect(mig).toMatch(/where n\.id in \([\s\S]*limit p_limit/);
    expect(mig).toContain("grant execute on function public.admin_notifications_archive_expired(integer, integer) to service_role;");
  });
});
