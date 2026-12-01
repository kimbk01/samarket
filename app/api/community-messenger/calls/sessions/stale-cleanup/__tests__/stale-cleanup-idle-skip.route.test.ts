/**
 * 통화 정리 예약 작업 — 진행·울림 통화가 0행일 때만 건너뜀, 있거나 읽기 오류면 지금처럼 정리
 * 분석서: docs/audit/supabase-request-surge-2026-11-18/call-stale-cleanup-idle-skip-impact-2026-12-01.md
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const cleanupActive = vi.fn(async () => ({ ended: 1 }));
const cleanupRinging = vi.fn(async () => ({ missed: 2, ringTimeoutSeconds: 45 }));
vi.mock("@/lib/community-messenger/call-session-heartbeat", () => ({
  cleanupStaleActiveCommunityMessengerCallSessions: () => cleanupActive(),
}));
vi.mock("@/lib/community-messenger/call-stale-ringing-cleanup", () => ({
  cleanupExpiredRingingCommunityMessengerCallSessions: () => cleanupRinging(),
}));
vi.mock("@/lib/security/cron-auth", () => ({ verifyCronRequestAuthorization: () => true }));

let precheckResult: { data: unknown; error: unknown } | "throw" = { data: [], error: null };
const inArgs: unknown[] = [];
vi.mock("@/lib/supabase/resolve-service-supabase-for-api", () => ({
  resolveServiceSupabaseForApi: () => ({
    from: (table: string) => {
      expect(table).toBe("community_messenger_call_sessions");
      const q = {
        select: () => q,
        in: (c: string, v: unknown) => (expect(c).toBe("status"), inArgs.push(v), q),
        limit: async () => {
          if (precheckResult === "throw") throw new Error("network");
          return precheckResult;
        },
      };
      return q;
    },
  }),
}));

import { GET } from "@/app/api/community-messenger/calls/sessions/stale-cleanup/route";

function req() {
  return new Request("http://x/api/community-messenger/calls/sessions/stale-cleanup", {
    headers: { authorization: "Bearer s" },
  }) as never;
}

beforeEach(() => {
  process.env.CRON_SECRET = "s";
  cleanupActive.mockClear();
  cleanupRinging.mockClear();
  inArgs.length = 0;
});

describe("통화 정리 예약 작업 — 미리 확인", () => {
  it("진행·울림 0행이면 두 정리를 건너뛴다(정책 읽기 포함)", async () => {
    precheckResult = { data: [], error: null };
    const res = await GET(req());
    const json = await res.json();
    expect(json).toEqual({ ok: true, ended: 0, missed: 0, ringTimeoutSeconds: null, skipped: "no_live_sessions" });
    expect(cleanupActive).not.toHaveBeenCalled();
    expect(cleanupRinging).not.toHaveBeenCalled();
    expect(inArgs).toEqual([["active", "ringing"]]);
  });

  it("1행이라도 있으면 지금처럼 두 정리를 실행한다", async () => {
    precheckResult = { data: [{ id: "s1" }], error: null };
    const json = await (await GET(req())).json();
    expect(json).toEqual({ ok: true, ended: 1, missed: 2, ringTimeoutSeconds: 45 });
    expect(cleanupActive).toHaveBeenCalledTimes(1);
    expect(cleanupRinging).toHaveBeenCalledTimes(1);
  });

  it("미리 읽기 오류·이상 응답·예외면 건너뛰지 않는다", async () => {
    for (const r of [{ data: null, error: { message: "x" } }, { data: null, error: null }, "throw" as const]) {
      precheckResult = r;
      cleanupActive.mockClear();
      cleanupRinging.mockClear();
      await GET(req());
      expect(cleanupActive).toHaveBeenCalledTimes(1);
      expect(cleanupRinging).toHaveBeenCalledTimes(1);
    }
  });
});
