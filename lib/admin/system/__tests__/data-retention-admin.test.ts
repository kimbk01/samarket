/**
 * 어드민 감사 8단계 — 시스템 › 자료 › 보관 기간 화면(최고관리자) · 백업 「삭제 요청」(실제 삭제 없음) ·
 * 감사 기록 이동 마이그레이션 · K1·K2 일회성 SQL.
 */
import "@/lib/i18n/admin-catalog";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("메뉴·화면", () => {
  it("시스템 › 자료 묶음에 보관 기간 메뉴(최고관리자)", async () => {
    const menu = read("components/admin/admin-menu.ts");
    const section = menu.slice(menu.indexOf('key: "system-section-data"'), menu.indexOf('key: "delivery-release-gate"'));
    expect(section).toContain('key: "system-data-retention"');
    expect(section).toContain('path: "/admin/system/data-retention"');
    const entry = section.slice(section.indexOf('key: "system-data-retention"'));
    expect(entry.slice(0, 200)).toContain('roles: ["master"]');
    expect(menu).toContain('"system-data-retention": "admin_menu_system_data_retention"');
  });

  it("페이지는 표준 머리·상태 부품·토스트를 쓴다", () => {
    const page = read("app/admin/system/data-retention/page.tsx");
    expect(page).toContain("AdminDataRetentionPage");
    const view = read("components/admin/system/AdminDataRetentionPage.tsx");
    expect(view).toMatch(/<AdminPageHeader\b/);
    expect(view).toContain("AdminStateViews");
    expect(view).toContain("useAdminToast");
    const code = view.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/[가-힣]/);
  });

  it("API 는 최고관리자만", () => {
    expect(read("app/api/admin/system/data-retention/route.ts")).toContain("requireSuperAdmin()");
    expect(read("app/api/admin/finance/archive/delete-request/route.ts")).toContain("requireSuperAdmin()");
  });
});

const requireSuperAdmin = vi.fn();
const notify = vi.fn();
const routeAudit = vi.fn(async (..._a: unknown[]) => undefined);
vi.mock("@/lib/admin/require-admin-permission", () => ({ requireSuperAdmin: () => requireSuperAdmin() }));
vi.mock("@/lib/admin/notifications/admin-notification-service", () => ({
  createAdminNotification: (...a: unknown[]) => notify(...a),
}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: (...a: unknown[]) => routeAudit(...a) }));

const item = (label: string, keepOriginal: string) => ({
  id: "00000000-0000-4000-8000-000000000001",
  label,
  source_schema: label,
  source_table: "t",
  row_count: 1,
  reason: "r",
  created_at: "2026-11-01T00:00:00Z",
  original_created_on: "2026-11-01",
  keep_original_until: keepOriginal,
  keep_archive_until: "2027-11-01",
  original_dropped_at: null,
  stored_bytes: 1,
  raw_bytes: 1,
});

describe("백업 삭제 요청 (R3 — 실행은 승인 유지)", () => {
  const rpc = vi.fn();
  const from = vi.fn();
  beforeEach(() => {
    rpc.mockReset().mockResolvedValue({ data: [item("backup_old_20261101", "2026-12-01"), item("backup_new", "2099-01-01")], error: null });
    from.mockReset();
    notify.mockReset().mockResolvedValue({ ok: true, created: 1, skippedRecipients: 0, pushed: 1 });
    routeAudit.mockClear();
    requireSuperAdmin.mockReset().mockResolvedValue({
      ok: true,
      actor: { userId: "admin-1", isSuperAdmin: true, profile: { nickname: "a" } },
      sb: { rpc, from },
    });
  });
  const post = async (body: unknown) => {
    const { POST } = await import("@/app/api/admin/finance/archive/delete-request/route");
    return POST(
      new Request("https://x.test/api/admin/finance/archive/delete-request", { method: "POST", body: JSON.stringify(body) }) as never
    );
  };

  it("기한 지난 묶음 → 감사 기록 + 관리자 알림, 표 삭제·쓰기 없음", async () => {
    const res = await post({ label: "backup_old_20261101", reason: "기한 지남" });
    expect(res.status).toBe(200);
    expect(from).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0]![0]).toBe("admin_archive_backup_list");
    expect(routeAudit).toHaveBeenCalledTimes(1);
    expect((routeAudit.mock.calls[0]![2] as { action: string }).action).toBe("data_backup.delete_requested");
    expect(notify).toHaveBeenCalledTimes(1);
    expect((notify.mock.calls[0]![1] as { kind: string; superAdminOnly: boolean })).toMatchObject({
      kind: "data_backup_delete_requested",
      superAdminOnly: true,
    });
  });

  it("사유 없음 → 400 · 기한 전 → 409 · 없는 묶음 → 404", async () => {
    expect((await post({ label: "backup_old_20261101" })).status).toBe(400);
    expect((await post({ label: "backup_new", reason: "이유 있음" })).status).toBe(409);
    expect((await post({ label: "nope", reason: "이유 있음" })).status).toBe(404);
    expect(routeAudit).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("최고관리자가 아니면 그대로 거절", async () => {
    const { NextResponse } = await import("next/server");
    requireSuperAdmin.mockResolvedValueOnce({ ok: false, response: NextResponse.json({ ok: false }, { status: 403 }) });
    expect((await post({ label: "backup_old_20261101", reason: "기한 지남" })).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("DB 파일 (적용은 Owner 승인 뒤)", () => {
  const migrations = readdirSync(join(root, "supabase/migrations"));

  it("감사 기록 2년 이동: archive 표 + 이동·삭제 함수 service_role 전용", () => {
    const f = migrations.find((m) => m.endsWith("_audit_logs_archive_retention.sql"));
    expect(f).toBeTruthy();
    const sql = read(`supabase/migrations/${f}`);
    expect(sql).toContain("create table if not exists archive.audit_logs_expired");
    expect(sql).toContain("function public.data_retention_archive_audit_logs(p_older_than timestamptz, p_limit integer)");
    expect(sql).toMatch(/revoke all on function public\.data_retention_archive_audit_logs\(timestamptz, integer\) from public, anon, authenticated/);
    expect(sql).toMatch(/grant execute on function public\.data_retention_archive_audit_logs\(timestamptz, integer\) to service_role/);
    expect(sql).toMatch(/least\(greatest\(coalesce\(p_limit, 0\), 0\), 5000\)/);
  });

  it("시각 색인 없는 대상 표에 색인 + 되돌리기 SQL (CONCURRENTLY 없음)", () => {
    const f = migrations.find((m) => m.endsWith("_audit_logs_archive_retention.sql"))!;
    const sql = read(`supabase/migrations/${f}`);
    for (const [table, col, name] of [
      ["community_messenger_call_signals", "created_at", "cm_call_signals_created_at_ret_idx"],
      ["community_messenger_call_events", "created_at", "cm_call_events_created_at_ret_idx"],
      ["community_messenger_call_session_participants", "created_at", "cm_call_session_participants_created_at_ret_idx"],
      ["notification_deliveries", "created_at", "notification_deliveries_created_at_ret_idx"],
      ["notification_campaign_deliveries", "created_at", "notification_campaign_deliveries_created_at_ret_idx"],
      ["admin_notifications", "archived_at", "admin_notifications_archived_at_ret_idx"],
    ] as const) {
      expect(name.length).toBeLessThanOrEqual(63);
      expect(sql).toMatch(new RegExp(`create index if not exists ${name}\\s+on public\\.${table} \\(${col}\\)`));
      expect(sql).toContain(`drop index if exists public.${name};`);
    }
    expect(sql).not.toMatch(/concurrently/i);
  });

  it("K1 일회성 SQL: 미등록 백업 2개 등록(표·행 수는 SQL 이 구함) · K2(이름 변경)는 취소 — 실제 표 이름이라", () => {
    expect(existsSync(join(root, "supabase/manual-apply-data-backup-registry-k1-k2.sql"))).toBe(false);
    const p = "supabase/manual-apply-data-backup-registry-k1.sql";
    expect(existsSync(join(root, p))).toBe(true);
    const sql = read(p);
    expect(sql).toContain("backup_20261202_notifications");
    expect(sql).toContain("backup_20261202_test_data");
    expect(sql).toContain("information_schema.tables");
    expect(sql).toContain("2027-01-01");
    expect(sql).toContain("2027-12-02");
    expect(sql).toContain("public_backup_tables");
    expect(sql).not.toMatch(/update\s+archive\.data_backups/i);
  });
});
