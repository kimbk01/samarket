/**
 * 2026-12-03 — 수동 「지금 동기화」: 예약 작업과 같은 DB 함수 1번(출처 admin_manual) · 실행 기록 남김 · 오류 코드 무변경.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, audit, allowed } = vi.hoisted(() => ({
  rpc: vi.fn(),
  audit: vi.fn(async () => {}),
  allowed: { v: true },
}));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () =>
    allowed.v
      ? { ok: true, sb: {}, actor: { userId: "00000000-0000-0000-0000-0000000000aa" } }
      : { ok: false, response: new Response(null, { status: 403 }) },
}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: audit }));
vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => ({ rpc }) }));

import { POST } from "@/app/api/admin/delivery-operation-alerts/sync/route";

const req = () => new Request("https://x.test/api/admin/delivery-operation-alerts/sync", { method: "POST" });
const ok = (extra: Record<string, unknown> = {}) => ({
  data: { ok: true, v: 1, heartbeat_error: null, auto_action_error: null, ...extra },
  error: null,
});

beforeEach(() => {
  rpc.mockReset();
  audit.mockClear();
  allowed.v = true;
});

describe("수동 지금 동기화", () => {
  it("성공 → DB 함수 1번(출처 admin_manual) · 감사 기록 · 200", async () => {
    rpc.mockResolvedValueOnce(ok());
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("delivery_alert_sync_tick", { p_source: "admin_manual" });
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("동기화 실패 → 500 sync_failed · 감사 기록 없음", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: { ok: false, v: 1, error: "boom" }, error: null });
    const res = await POST(req());
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).toContain("sync_failed");
    expect(audit).not.toHaveBeenCalled();
  });

  it("자동 조치만 실패 → 500 auto_actions_failed (예전과 같은 코드)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValueOnce(ok({ auto_action_error: "x" }));
    const res = await POST(req());
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).toContain("auto_actions_failed");
  });

  it("함수 없음 → 503 rpc_missing", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "Could not find the function" } });
    const res = await POST(req());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: "rpc_missing" });
  });

  it("권한 없음 → 403 · DB 안 부름", async () => {
    allowed.v = false;
    expect((await POST(req())).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("함수 2개를 따로 부르던 예전 코드가 남지 않음", () => {
    const src = readFileSync(join(process.cwd(), "app/api/admin/delivery-operation-alerts/sync/route.ts"), "utf8");
    expect(src).not.toContain('"sync_delivery_operation_alert_events"');
    expect(src).not.toContain('"run_delivery_operation_alert_auto_actions"');
  });
});

describe("마이그레이션 — 출처 칸", () => {
  it("기본 vercel_cron · 허용 값만 · 옛 시그니처 삭제 · service_role 만", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20271203140000_delivery_alert_sync_tick_source.sql"), "utf8");
    expect(sql).toContain("drop function if exists public.delivery_alert_sync_tick();");
    expect(sql).toContain("delivery_alert_sync_tick(p_source text default 'vercel_cron')");
    expect(sql).toContain("when p_source in ('vercel_cron', 'admin_manual') then p_source else 'unknown'");
    expect(sql).toContain("revoke all on function public.delivery_alert_sync_tick(text) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.delivery_alert_sync_tick(text) to service_role;");
  });
});
