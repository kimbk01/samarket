import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

/** POST /api/me/install-source — 비로그인 거절 · 처음 값 유지(중복 무시) · 잘못된 입력 400 · 원문·클릭 ID 저장 안 함 */
let authOk = true;
vi.mock("@/lib/auth/api-session", () => ({
  requireAuthenticatedUserId: async () =>
    authOk
      ? { ok: true, userId: "11111111-1111-4111-8111-111111111111" }
      : { ok: false, response: NextResponse.json({ ok: false }, { status: 401 }) },
}));
vi.mock("@/lib/http/api-route", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return { ...real, enforceRateLimit: async () => ({ ok: true }), getRateLimitKey: () => "k" };
});
const upsert = vi.fn(async (_row: Record<string, unknown>, _opt: Record<string, unknown>) => ({ error: null as null | { code: string; message: string } }));
vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: () => ({ from: () => ({ upsert }) }),
}));

import { POST } from "@/app/api/me/install-source/route";

const req = (body: unknown) =>
  new NextRequest("https://x.test/api/me/install-source", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

beforeEach(() => {
  authOk = true;
  upsert.mockClear();
  upsert.mockImplementation(async () => ({ error: null }));
});

describe("POST /api/me/install-source", () => {
  it("비로그인 401, 저장 안 함", async () => {
    authOk = false;
    const res = await POST(req({ platform: "android", available: true, referrer: "gclid=x" }));
    expect(res.status).toBe(401);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("Android 리퍼러 → 분류해 저장, 처음 값 유지(onConflict ignore), 클릭 ID 값·원문 저장 안 함", async () => {
    const res = await POST(
      req({ platform: "android", available: true, referrer: "utm_source=google&utm_medium=cpc&gclid=SECRETCLICK", referrer_click_ts: 1764400000, install_begin_ts: 1764400100, app_version: "1.2.8 (93)" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, source: "google_ads" });
    const [row, opt] = upsert.mock.calls[0];
    expect(opt).toEqual({ onConflict: "user_id,platform", ignoreDuplicates: true });
    expect(row).toMatchObject({ platform: "android", source: "google_ads", has_gclid: true, utm_source: "google", app_version: "1.2.8 (93)" });
    expect(JSON.stringify(row)).not.toContain("SECRETCLICK");
  });

  it("리퍼러를 못 읽은 Android → unavailable, 시각 없음", async () => {
    await POST(req({ platform: "android", available: false, referrer: "utm_source=meta", referrer_click_ts: 1764400000 }));
    expect(upsert.mock.calls[0][0]).toMatchObject({ source: "unavailable", utm_source: null, referrer_click_at: null });
  });

  it("iOS → ios_unknown", async () => {
    const res = await POST(req({ platform: "ios", available: false }));
    expect(await res.json()).toEqual({ ok: true, source: "ios_unknown" });
  });

  it("플랫폼 없음·너무 긴 리퍼러 → 400", async () => {
    expect((await POST(req({ platform: "web" }))).status).toBe(400);
    expect((await POST(req({ platform: "android", available: true, referrer: "a".repeat(5000) }))).status).toBe(400);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("DB 오류 → 500", async () => {
    upsert.mockImplementation(async () => ({ error: { code: "42P01", message: "x" } }));
    expect((await POST(req({ platform: "ios" }))).status).toBe(500);
  });
});
