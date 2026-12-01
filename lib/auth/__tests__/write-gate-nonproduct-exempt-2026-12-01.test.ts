/**
 * Amendment 2026-12-01 — 회원 쓰기가 아닌 POST 5개 (`write-gate-nonproduct-exempt-design-2026-12-01.md`).
 * 광고 기록 2개: 쓰기·읽기 관문 없이 통과. 읽기 2개·성능 기록 1개: 쓰기 관문 대신 GET 과 같은 읽기 관문(차단·탈퇴 403).
 * 준비 코드는 api-member-gate-p2.test.ts 와 같다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { MemberLifecycleAuthorityResult } from "@/lib/auth/resolve-member-lifecycle-authority";

const SESSION_COOKIE = "sb-proj-auth-token=abc";

function req(path: string, method: string, cookie?: string): NextRequest {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  return new NextRequest(`http://localhost${path}`, { method, headers });
}

function mockIdentity(impl: () => Promise<{ userId: string | null; transientError: boolean; terminalAuthFailure: boolean }>) {
  vi.doMock("@/lib/auth/proxy-auth-session-cache", () => ({
    peekProxyAuthSessionCache: () => null,
    proxyAuthCookieFingerprint: () => "fp",
    setProxyAuthSessionCache: () => {},
  }));
  vi.doMock("@/lib/env/runtime", () => ({
    requireSupabaseEnv: () => ({ ok: true, url: "http://supabase.local", anonKey: "anon" }),
  }));
  vi.doMock("@supabase/ssr", () => ({ createServerClient: () => ({}) }));
  vi.doMock("@/lib/auth/resolve-proxy-auth-from-supabase", () => ({
    resolveProxyAuthFromSupabase: impl,
  }));
}

function mockLifecycle(result: MemberLifecycleAuthorityResult, spy = vi.fn()) {
  vi.doMock("@/lib/auth/resolve-member-lifecycle-authority", async () => {
    const actual = await vi.importActual<typeof import("@/lib/auth/resolve-member-lifecycle-authority")>(
      "@/lib/auth/resolve-member-lifecycle-authority",
    );
    return {
      ...actual,
      resolveMemberLifecycleAuthority: async (...args: unknown[]) => {
        spy(...args);
        return result;
      },
    };
  });
  return spy;
}

const resolvedAs = (status: string, deleted_at: string | null = null): MemberLifecycleAuthorityResult => ({
  kind: "RESOLVED",
  profile: { status, deleted_at },
  lifecycle: deleted_at ? "withdrawn" : (status as "blocked" | "suspended" | "active"),
  source: "cache",
});

const RECORD_POSTS = ["/api/launch-intro/events", "/api/feed-ads/events"];
/** 읽기 2개 + 로그인 회원 성능 기록 1개 — 읽기 관문(클레임 우선) */
const READ_POSTS = [
  "/api/community-messenger/trade-chat-list-meta",
  "/api/posts/listing-visibility",
  "/api/community-messenger/monitoring/events",
];

describe("Amendment 2026-12-01 — 회원 쓰기가 아닌 POST 5개", () => {
  beforeEach(() => vi.resetModules());

  it("광고 기록 2개·읽기 관문 3개는 쓰기 관문을 거치지 않는다(신원 확인·회원 상태 DB 읽기 0)", async () => {
    const identity = vi.fn(async () => ({ userId: "u-blocked", transientError: false, terminalAuthFailure: false }));
    mockIdentity(identity);
    const lifecycle = mockLifecycle(resolvedAs("blocked"));
    const { enforceApiMemberMutationPolicy } = await import("@/lib/auth/enforce-api-member-mutation-policy");
    for (const p of [...RECORD_POSTS, ...READ_POSTS]) {
      expect(await enforceApiMemberMutationPolicy(req(p, "POST", SESSION_COOKIE))).toBeNull();
    }
    expect(identity).not.toHaveBeenCalled();
    expect(lifecycle).not.toHaveBeenCalled();
  });

  it("광고 기록 2개는 읽기 관문도 거치지 않는다(비로그인 방문자와 같은 기록)", async () => {
    const identity = vi.fn(async () => ({ userId: "u-blocked", transientError: false, terminalAuthFailure: false }));
    mockIdentity(identity);
    mockLifecycle(resolvedAs("blocked"));
    const { enforceApiMemberReadPolicy } = await import("@/lib/auth/enforce-api-member-read-policy");
    for (const p of RECORD_POSTS) expect(await enforceApiMemberReadPolicy(req(p, "POST", SESSION_COOKIE))).toBeNull();
    expect(identity).not.toHaveBeenCalled();
  });

  it("읽기 관문 3개 — 차단·탈퇴 회원 403(성능 기록 가짜 값 막음), 정지 통과", async () => {
    mockIdentity(async () => ({ userId: "u-blocked", transientError: false, terminalAuthFailure: false }));
    mockLifecycle(resolvedAs("blocked"));
    let mod = await import("@/lib/auth/enforce-api-member-read-policy");
    for (const p of READ_POSTS) {
      const res = await mod.enforceApiMemberReadPolicy(req(p, "POST", SESSION_COOKIE));
      expect(res?.status).toBe(403);
      expect((await res!.json()).code).toBe("account_restricted");
    }
    vi.resetModules();
    mockIdentity(async () => ({ userId: "u-w", transientError: false, terminalAuthFailure: false }));
    mockLifecycle(resolvedAs("deleted", "2026-01-01T00:00:00Z"));
    mod = await import("@/lib/auth/enforce-api-member-read-policy");
    for (const p of READ_POSTS) expect((await mod.enforceApiMemberReadPolicy(req(p, "POST", SESSION_COOKIE)))?.status).toBe(403);
    vi.resetModules();
    mockIdentity(async () => ({ userId: "u-s", transientError: false, terminalAuthFailure: false }));
    mockLifecycle(resolvedAs("suspended"));
    mod = await import("@/lib/auth/enforce-api-member-read-policy");
    for (const p of READ_POSTS) expect(await mod.enforceApiMemberReadPolicy(req(p, "POST", SESSION_COOKIE))).toBeNull();
  });

  it("비슷한 이름의 다른 쓰기는 지금처럼 쓰기 관문 — 차단 회원 거부", async () => {
    mockIdentity(async () => ({ userId: "u-blocked", transientError: false, terminalAuthFailure: false }));
    vi.doMock("@/lib/auth/load-member-write-gate-snapshot", () => ({ loadMemberWriteGateSnapshot: async () => null }));
    vi.doMock("@/lib/auth/resolve-member-lifecycle-authority", async () => {
      const actual = await vi.importActual<typeof import("@/lib/auth/resolve-member-lifecycle-authority")>(
        "@/lib/auth/resolve-member-lifecycle-authority",
      );
      return { ...actual, resolveMemberLifecycleAuthority: async () => resolvedAs("blocked") };
    });
    const { enforceApiMemberMutationPolicy } = await import("@/lib/auth/enforce-api-member-mutation-policy");
    for (const p of [
      "/api/launch-intro/events/x",
      "/api/feed-ads/events-extra",
      "/api/community-messenger/monitoring",
      "/api/community-messenger/monitoring/events/x",
      "/api/posts/listing-visibility/x",
      "/api/community-messenger/trade-chat-list-meta2",
    ]) {
      const res = await enforceApiMemberMutationPolicy(req(p, "POST", SESSION_COOKIE));
      expect(res, p).not.toBeNull();
      expect(res!.status, p).toBe(403);
    }
  });

  it("읽기 관문 3개는 POST 만 — 다른 메서드는 읽기 관문 대상 아님 — DELETE 같은 다른 메서드는 읽기 관문 대상 아님", async () => {
    const identity = vi.fn(async () => ({ userId: "u-blocked", transientError: false, terminalAuthFailure: false }));
    mockIdentity(identity);
    mockLifecycle(resolvedAs("blocked"));
    const { enforceApiMemberReadPolicy } = await import("@/lib/auth/enforce-api-member-read-policy");
    expect(await enforceApiMemberReadPolicy(req(READ_POSTS[0]!, "DELETE", SESSION_COOKIE))).toBeNull();
    expect(identity).not.toHaveBeenCalled();
  });
});
