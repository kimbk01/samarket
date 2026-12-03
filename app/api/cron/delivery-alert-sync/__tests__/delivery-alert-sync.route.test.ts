/**
 * 2026-12-03 A안 — 배달 경고 동기화 예약 작업: 실행 1번 = DB 함수 1번, 주문 지연 검사와 따로.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const authorized = { v: true };
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => ({ rpc }) }));
vi.mock("@/lib/security/cron-auth", () => ({ verifyCronRequestAuthorization: () => authorized.v }));
vi.mock("@/lib/security/cron-side-effect-gate", () => ({ rejectCronIfSideEffectsBlocked: () => null }));

import { GET } from "@/app/api/cron/delivery-alert-sync/route";

const req = () => new Request("https://x.test/api/cron/delivery-alert-sync");

beforeEach(() => {
  rpc.mockReset();
  authorized.v = true;
  process.env.CRON_SECRET = "s";
});

describe("delivery-alert-sync cron", () => {
  it("성공 → Supabase 1번 · 200", async () => {
    rpc.mockResolvedValueOnce({ data: { ok: true, v: 1, heartbeat_error: null, auto_action_error: null }, error: null });
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe("delivery_alert_sync_tick");
  });

  it("자동 조치 오류만 → 200 · 로그", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: { ok: true, v: 1, heartbeat_error: null, auto_action_error: "x" }, error: null });
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(err).toHaveBeenCalledWith("[cron delivery-alert-sync] auto_actions", "x");
    err.mockRestore();
  });

  it("동기화 실패 → 500", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: { ok: false, v: 1, error: "boom" }, error: null });
    expect((await GET(req())).status).toBe(500);
    err.mockRestore();
  });

  it("함수 없음 → 500 tick_unavailable (다른 경로로 대신하지 않음)", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValueOnce({ data: null, error: { message: "function does not exist" } });
    const res = await GET(req());
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: "tick_unavailable" });
    expect(rpc).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });

  it("인증 실패 → 401 · DB 안 부름", async () => {
    authorized.v = false;
    expect((await GET(req())).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("vercel.json 에 5분 일정 · 주문 지연 검사와 별도 항목", () => {
    const v = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as {
      crons: { path: string; schedule: string }[];
    };
    expect(v.crons.find((c) => c.path === "/api/cron/delivery-alert-sync")?.schedule).toBe("*/5 * * * *");
    expect(v.crons.find((c) => c.path === "/api/cron/store-orders-sla-scan")?.schedule).toBe("*/5 * * * *");
    const sla = readFileSync(join(process.cwd(), "app/api/cron/store-orders-sla-scan/route.ts"), "utf8");
    expect(sla).not.toContain("delivery_alert_sync_tick");
  });
});
