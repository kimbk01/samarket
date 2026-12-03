/**
 * 2026-12-03 — 깨진 Supabase 로그인 쿠키가 서버 기록에 토큰 전체를 남기던 결함 (Auth HARD LOCK Amendment 2026-12-03).
 * 값은 모두 가짜(FAKE_…)다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createChunks, createServerClient, stringToBase64URL } from "@supabase/ssr";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  findCorruptSupabaseAuthCookies,
  sanitizeSupabaseAuthCookiesForServer,
} from "@/lib/supabase/sanitize-supabase-auth-cookies";

const KEY = "sb-example-auth-token";
const FAKE_ACCESS = "FAKE_ACCESS_TOKEN_" + "a".repeat(6000);
const FAKE_REFRESH = "FAKE_REFRESH_TOKEN_456";
const session = {
  access_token: FAKE_ACCESS,
  token_type: "bearer",
  expires_in: 3600,
  expires_at: 4102444800,
  refresh_token: FAKE_REFRESH,
  user: { id: "00000000-0000-0000-0000-000000000000", email: "fake@example.invalid" },
};

/** 라이브러리와 같은 방식으로 만든 정상 쿠키 (base64- · 조각) */
function goodCookies(value: unknown = session): { name: string; value: string }[] {
  return createChunks(KEY, "base64-" + stringToBase64URL(JSON.stringify(value)));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("깨진 로그인 쿠키 찾기", () => {
  it("정상 조각 쿠키는 그대로 (같은 배열)", () => {
    const c = goodCookies();
    expect(c.length).toBeGreaterThan(1);
    expect(findCorruptSupabaseAuthCookies(c)).toEqual([]);
    expect(sanitizeSupabaseAuthCookiesForServer(c, "t")).toBe(c);
  });

  it("정상 한 덩어리(base64 아님)도 그대로", () => {
    const c = [{ name: KEY, value: JSON.stringify({ access_token: "x", refresh_token: "y", expires_at: 1 }) }];
    expect(findCorruptSupabaseAuthCookies(c)).toEqual([]);
  });

  it("섞였어도 JSON 으로 읽히면(토큰 글자만 엉킴) 건드리지 않는다 — 라이브러리가 객체로 받아 토큰이 찍히지 않음", () => {
    const a = goodCookies(); // 3조각
    const b = goodCookies({ ...session, access_token: "FAKE_OTHER_" + "b".repeat(3000) }); // 2조각
    expect(a.length).toBe(3);
    expect(b.length).toBe(2);
    expect(findCorruptSupabaseAuthCookies([b[0]!, a[1]!, a[2]!])).toEqual([]);
  });

  it("마지막 조각이 빠지면(3조각 중 .0 .1 만) 묶음 값을 비우고(이름 유지), 기록에는 값이 없다", () => {
    const a = goodCookies();
    const mixed = [a[0]!, a[1]!, { name: "dibay_app", value: "android" }, { name: `${KEY}-code-verifier`, value: "v" }];
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const out = sanitizeSupabaseAuthCookiesForServer(mixed, "test", { path: "/api/x" });
    // 깨진 묶음은 이름을 남기고 값만 비운다 (새 세션을 쓸 때 라이브러리가 옛 조각을 지우게)
    expect(out.filter((c) => c.value !== "").map((c) => c.name).sort()).toEqual(["dibay_app", `${KEY}-code-verifier`].sort());
    expect(out.filter((c) => c.value === "").map((c) => c.name).sort()).toEqual([`${KEY}.0`, `${KEY}.1`]);
    expect(warn).toHaveBeenCalledTimes(1);
    const line = warn.mock.calls.map((c) => c.map(String).join(" ")).join("\n");
    expect(line).toContain("[auth-cookie-corrupt]");
    expect(line).toContain('"path":"/api/x"');
    expect(line).toContain('"app":true');
    expect(line).not.toContain("FAKE_");
    expect(line).not.toContain("fake@example.invalid");
  });

  it("조각이 빠지면(.0 만 있고 뒤 조각 없음) 뺀다 · 문자열 JSON(not_object) 도 뺀다", () => {
    const a = goodCookies();
    expect(findCorruptSupabaseAuthCookies([a[0]!])[0]?.shape.reason).toBe("json_parse_failed");
    const str = [{ name: KEY, value: "base64-" + stringToBase64URL(JSON.stringify("just a string")) }];
    expect(findCorruptSupabaseAuthCookies(str)[0]?.shape.reason).toBe("not_object");
  });

  it(".0 없이 .1 만 있으면 라이브러리도 세션 없음 — 건드리지 않음", () => {
    const a = goodCookies();
    expect(findCorruptSupabaseAuthCookies([a[1]!])).toEqual([]);
  });
});

describe("서버 클라이언트 — 토큰이 기록에 찍히지 않는다", () => {
  async function runServerClient(getAll: () => { name: string; value: string }[]): Promise<string> {
    const logged: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => {
      logged.push(a.map(String).join(" "));
    });
    vi.spyOn(console, "warn").mockImplementation((...a: unknown[]) => {
      logged.push(a.map(String).join(" "));
    });
    const sb = createServerClient("https://example.supabase.co", "anon", {
      cookies: { getAll, setAll() {} },
      global: { fetch: async () => new Response("{}", { status: 401 }) },
    });
    await sb.auth.getSession().catch(() => null);
    return logged.join("\n");
  }

  const broken = () => {
    const a = goodCookies();
    return [a[0]!]; // 뒤 조각 누락 → JSON 아님
  };

  it("고치기 전 재현: 그대로 넘기면 라이브러리가 토큰 글자를 console.error 로 찍는다", async () => {
    const out = await runServerClient(broken);
    expect(out).toContain("Cannot create property 'user' on string");
    expect(out).toContain("FAKE_ACCESS_TOKEN_");
  });

  it("고친 뒤: 검사를 거치면 토큰 글자가 어디에도 찍히지 않는다", async () => {
    const out = await runServerClient(() => sanitizeSupabaseAuthCookiesForServer(broken(), "test"));
    expect(out).not.toContain("FAKE_ACCESS_TOKEN_");
    expect(out).not.toContain("Cannot create property 'user'");
    expect(out).toContain("[auth-cookie-corrupt]");
  });
});

describe("쓰기 경로 — 깨진 쿠키 위에 새 세션을 쓰면 옛 조각이 지워진다 (재감사 2026-12-03)", () => {
  it("옛 3조각(깨짐) → 새 세션 쓰기: .2 는 maxAge 0 으로 지움 · 새 값은 정상 JSON", async () => {
    const old = goodCookies(); // 3조각
    const corrupt = [old[0]!, old[1]!, { ...old[2]!, value: "@@broken@@" }];
    expect(findCorruptSupabaseAuthCookies(corrupt)).toHaveLength(1);
    const written: { name: string; value: string; options?: { maxAge?: number } }[] = [];
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => {
      errors.push(a.map(String).join(" "));
    });
    const newSession = {
      access_token: "FAKE_NEW_" + "c".repeat(200),
      token_type: "bearer",
      expires_in: 3600,
      expires_at: 4102444800,
      refresh_token: "FAKE_NEW_REFRESH",
      user: { id: "00000000-0000-0000-0000-000000000001", aud: "authenticated", email: "fake2@example.invalid" },
    };
    const sb = createServerClient("https://example.supabase.co", "anon", {
      cookies: {
        getAll: () => sanitizeSupabaseAuthCookiesForServer(corrupt, "test"),
        setAll: (c: { name: string; value: string; options?: unknown }[]) => {
          written.push(...(c as typeof written));
        },
      },
      global: { fetch: async () => new Response(JSON.stringify(newSession), { status: 200, headers: { "content-type": "application/json" } }) },
    });
    const { error } = await sb.auth.refreshSession({ refresh_token: "FAKE_OLD_REFRESH" });
    expect(error).toBeNull();
    const del = written.filter((c) => c.options?.maxAge === 0).map((c) => c.name);
    const set = written.filter((c) => c.options?.maxAge !== 0);
    expect(set.map((c) => c.name)).toContain(KEY);
    expect(del).toEqual(expect.arrayContaining([`${KEY}.0`, `${KEY}.1`, `${KEY}.2`]));
    expect(findCorruptSupabaseAuthCookies(set.map((c) => ({ name: c.name, value: c.value })))).toEqual([]);
    expect(errors.join("\n")).not.toContain("FAKE_");
  });
});

describe("계약 — 서버 Supabase 클라이언트는 모두 검사를 거친다", () => {
  const SITES = [
    "app/api/auth/logout/route.ts",
    "app/api/auth/native/exchange/route.ts",
    "app/api/auth/qr-login/status/route.ts",
    "app/api/auth/session/route.ts",
    "app/auth/callback/route.ts",
    "lib/auth/enforce-api-member-mutation-policy.ts",
    "lib/auth/oauth/supabase-oauth-start.server.ts",
    "lib/supabase/resolve-posts-read-clients.ts",
    "lib/supabase/supabase-server-route.ts",
    "proxy.ts",
  ];
  /** 쿠키를 넘기지 않는 곳(getAll 이 빈 배열) — 토큰 확인 전용 */
  const NO_COOKIE_SITES = ["lib/auth/member-token-claims.ts"];

  it("각 파일의 createServerClient 수 = getAll 검사 수", () => {
    for (const f of SITES) {
      const src = readFileSync(join(process.cwd(), f), "utf8");
      const clients = (src.match(/createServerClient(?:<[^>]*>)?\(/g) ?? []).length;
      const sanitized = (src.match(/sanitizeSupabaseAuthCookiesForServer\(/g) ?? []).length;
      expect(clients, f).toBeGreaterThan(0);
      expect(sanitized, f).toBe(clients);
    }
    const claims = readFileSync(join(process.cwd(), NO_COOKIE_SITES[0]!), "utf8");
    expect(claims).toMatch(/getAll\(\) \{\s*return \[\];/);
  });

  it("목록 밖에 새 서버 클라이언트가 생기면 실패", async () => {
    const { execSync } = await import("node:child_process");
    const out = execSync(
      "git grep -l -E 'createServerClient(<[^>]*>)?\\(' -- app lib proxy.ts components ':!**/__tests__/**'",
      { cwd: process.cwd(), encoding: "utf8" }
    );
    const files = out.split("\n").filter(Boolean).sort();
    expect(files).toEqual([...SITES, ...NO_COOKIE_SITES].sort());
  });
});
