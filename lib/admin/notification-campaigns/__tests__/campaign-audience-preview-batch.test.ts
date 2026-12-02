/**
 * 알림 1단계 재감사(2026-12-02) — 보내기 창 받는 사람 미리보기 병목(회원마다 기기 읽기 2번 → 200명 묶음).
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("받는 사람 미리보기 — 기기 읽기 묶음 (병목 수정)", () => {
  it("대상 450명이어도 기기·웹 푸시 읽기는 200명 묶음마다 1번씩 (회원마다 읽지 않음)", async () => {
    const userIds = Array.from({ length: 450 }, (_, i) => `u${i}`);
    vi.doMock("@/lib/admin/notification-campaigns/campaign-target-scan", () => ({
      countCampaignProfileAudience: async () => ({ userIds, truncated: false }),
    }));
    vi.doMock("@/lib/admin/notification-campaigns/campaign-eligibility", () => ({
      loadCampaignPreferenceSnapshots: async (_svc: unknown, ids: string[]) => new Map(ids.map((id) => [id, {}])),
      decideCampaignPushFromPreferences: () => ({ allowed: true }),
    }));
    const calls: string[] = [];
    const svc = {
      from(table: string) {
        calls.push(table);
        const chain: Record<string, unknown> = {};
        let ids: string[] = [];
        for (const m of ["select", "eq", "order"]) chain[m] = () => chain;
        chain.in = (_c: string, v: string[]) => ((ids = v), chain);
        chain.then = (resolve: (r: unknown) => void) =>
          resolve({
            data:
              table === "user_devices"
                ? ids.filter((_, i) => i % 2 === 0).map((uid) => ({
                    user_id: uid,
                    id: `d-${uid}`,
                    platform: "android",
                    device_id: `dev-${uid}`,
                    push_token: `tok-${uid}`,
                    push_provider: "fcm",
                    environment: "production",
                  }))
                : [],
            error: null,
          });
        return chain;
      },
    };
    const { previewCampaignAudience } = await import("@/lib/admin/notification-campaigns/campaign-audience-preview");
    const r = await previewCampaignAudience(svc as never, { type: "notice", channel: "push_and_in_app", target_type: "all" } as never);
    expect(calls.filter((t) => t === "user_devices").length).toBe(3);
    expect(calls.filter((t) => t === "web_push_subscriptions").length).toBe(3);
    expect(r.pushEligibleUsers).toBe(225);
    expect(r.excludedNoDevice).toBe(225);
    expect(r.pushPreviewFailed).toBe(false);
  });
});
