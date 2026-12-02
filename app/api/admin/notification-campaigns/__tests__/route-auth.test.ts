import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 쓰는 코드를 실행한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const requireAdminApiUser = vi.fn();
const tryCreateSupabaseServiceClient = vi.fn();
const runNotificationCampaignSendBatch = vi.fn();

vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: () => requireAdminApiUser(),
}));

vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: () => tryCreateSupabaseServiceClient(),
}));

vi.mock("@/lib/admin/notification-campaigns/run-campaign-send-batch", () => ({
  runNotificationCampaignSendBatch: (...args: unknown[]) => runNotificationCampaignSendBatch(...args),
}));

describe("admin notification campaign routes auth", () => {
  beforeEach(() => {
    vi.resetModules();
    requireAdminApiUser.mockReset();
    tryCreateSupabaseServiceClient.mockReset();
    runNotificationCampaignSendBatch.mockReset();
  });

  it("returns 403 on detail route when non-admin", async () => {
    requireAdminApiUser.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 }),
    });
    const { GET } = await import("@/app/api/admin/notification-campaigns/[campaignId]/route");
    const res = await GET({} as never, { params: Promise.resolve({ campaignId: "c1" }) });
    expect(res.status).toBe(403);
  });

  it("returns 403 on list/create route when non-admin", async () => {
    requireAdminApiUser.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 }),
    });
    const route = await import("@/app/api/admin/notification-campaigns/route");
    const getRes = await route.GET(
      { url: "https://samarket.vercel.app/api/admin/notification-campaigns" } as never
    );
    const postRes = await route.POST(
      new Request("https://samarket.vercel.app/api/admin/notification-campaigns", {
        method: "POST",
        body: JSON.stringify({}),
      }) as never
    );
    expect(getRes.status).toBe(403);
    expect(postRes.status).toBe(403);
  });

  it("returns 403 on send route when non-admin", async () => {
    requireAdminApiUser.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 }),
    });
    const { POST } = await import("@/app/api/admin/notification-campaigns/[campaignId]/send/route");
    const res = await POST({} as never, { params: Promise.resolve({ campaignId: "c1" }) });
    expect(res.status).toBe(403);
  });

  // 재감사 2026-11-02 A10 — 받은 사람·다시 보내기·업데이트 내역도 같은 관리자 가드.
  it("returns 403 on recipients / resend / sent history / auto status routes when non-admin", async () => {
    requireAdminApiUser.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 }),
    });
    const recipients = await import("@/app/api/admin/notification-campaigns/[campaignId]/recipients/route");
    const resend = await import("@/app/api/admin/notification-campaigns/[campaignId]/resend/route");
    // 알림 감사 2026-12-02 1단계 — 옛 업데이트 내역·매장 알림 탭 API 는 발송 내역·자동 알림 현황 API 로 옮김
    const releases = await import("@/app/api/admin/notification-history/route");
    const ctx = { params: Promise.resolve({ campaignId: "c1" }) };
    const r1 = await recipients.GET(
      { nextUrl: new URL("https://samarket.vercel.app/api/admin/notification-campaigns/c1/recipients") } as never,
      ctx
    );
    const r2 = await resend.POST({} as never, ctx);
    const r3 = await releases.GET(
      { nextUrl: new URL("https://samarket.vercel.app/api/admin/notification-history") } as never
    );
    expect(r1.status).toBe(403);
    expect(r2.status).toBe(403);
    expect(r3.status).toBe(403);
    // S2·S3 — 반복 설정 변경 · 매장 알림 결과
    const recurrence = await import("@/app/api/admin/notification-campaigns/[campaignId]/recurrence/route");
    const owner = await import("@/app/api/admin/notification-auto-status/route");
    const r4 = await recurrence.POST({} as never, ctx);
    const r5 = await owner.GET(
      { nextUrl: new URL("https://samarket.vercel.app/api/admin/notification-auto-status") } as never
    );
    const preview = await import("@/app/api/admin/notification-campaigns/recurrence-preview/route");
    const r6 = await preview.GET(
      { nextUrl: new URL("https://samarket.vercel.app/api/admin/notification-campaigns/recurrence-preview") } as never
    );
    expect(r4.status).toBe(403);
    expect(r5.status).toBe(403);
    expect(r6.status).toBe(403);
    expect(tryCreateSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it("scopes campaignId lookup exactly", async () => {
    requireAdminApiUser.mockResolvedValue({ ok: true, userId: "admin-1" });
    const eqSpy = vi.fn(() => ({ maybeSingle: async () => ({ data: null, error: null }) }));
    const svc = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({ eq: eqSpy })),
      })),
    };
    tryCreateSupabaseServiceClient.mockReturnValue(svc);
    const { GET } = await import("@/app/api/admin/notification-campaigns/[campaignId]/route");
    const res = await GET({} as never, { params: Promise.resolve({ campaignId: "campaign-own-only" }) });
    expect(eqSpy).toHaveBeenCalledWith("id", "campaign-own-only");
    expect([404, 200]).toContain(res.status);
  });
});
