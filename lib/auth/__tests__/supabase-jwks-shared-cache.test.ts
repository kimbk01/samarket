import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 2026-12-05 로그인 공개 키 서버 공유 기억 (설계 request-overhead-shared-cache-design-2026-12-04 §4-1 · Auth Amendment 2026-12-05).
 * - 공유 기억 성공 → getClaims 에 `jwks` 를 넘긴다 · 같은 서버에서는 300초 다시 읽지 않음
 * - 실패·빈 값·모양 틀림 → 기존 옵션 그대로(라이브러리 기본 동작) · 틀린 값은 기억하지 않음
 * - 라이브러리: 넘긴 키 묶음에 토큰의 kid 가 없으면 지금처럼 직접 받아 온다 (키 교체 안전) — 실제 서명 토큰으로 확인
 * - getClaims 를 부르는 서버 코드 5곳 모두 키를 넘긴다 (proxy 3곳은 빌드 묶음 우선 — supabase-jwks-build-pin.test.ts)
 */
const h = vi.hoisted(() => ({ broken: false, store: new Map<string, unknown>() }));

vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>, keyParts: string[]) => async () => {
    if (h.broken) throw new Error("Invariant: incrementalCache missing in unstable_cache");
    const key = keyParts.join("|");
    if (h.store.has(key)) return h.store.get(key);
    const v = await fn();
    h.store.set(key, v);
    return v;
  },
  revalidateTag: () => undefined,
}));

import {
  getSupabaseJwksShared,
  parseSupabaseJwks,
  resetSupabaseJwksSharedCacheForTests,
  withSharedSupabaseJwks,
} from "@/lib/auth/supabase-jwks-shared-cache";

const SUPABASE_URL = "https://example-ref.supabase.co";

async function makeEcKey(kid: string) {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pub = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  return { privateKey: pair.privateKey, jwk: { ...pub, kid, alg: "ES256", key_ops: ["verify"], ext: true } };
}

function b64url(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  return Buffer.from(bytes).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function signEs256(privateKey: CryptoKey, kid: string, payload: Record<string, unknown>): Promise<string> {
  const head = b64url(JSON.stringify({ alg: "ES256", typ: "JWT", kid }));
  const body = b64url(JSON.stringify(payload));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
}

describe("supabase jwks shared cache", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    resetSupabaseJwksSharedCacheForTests();
    h.broken = false;
    h.store.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("성공 → jwks 를 더하고 기존 옵션 유지 · 같은 서버 두 번째는 다시 읽지 않음", async () => {
    const { jwk } = await makeEcKey("k1");
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }));
    const opts = await withSharedSupabaseJwks({ allowExpired: true });
    expect(opts).toEqual({ allowExpired: true, jwks: { keys: [jwk] } });
    await withSharedSupabaseJwks();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`);
  });

  it("공유 기억 실패 → 기존 옵션 그대로 (키 없음 = 라이브러리 기본)", async () => {
    h.broken = true;
    expect(await withSharedSupabaseJwks({ allowExpired: true })).toEqual({ allowExpired: true });
    expect(await withSharedSupabaseJwks()).toBeUndefined();
  });

  it("HTTP 오류·빈 키·대칭 키만 → undefined, 기억하지 않음 · 실패는 60초 동안 다시 시도하지 않음", async () => {
    const bad = [
      new Response("x", { status: 500 }),
      new Response(JSON.stringify({ keys: [] }), { status: 200 }),
      new Response(JSON.stringify({ keys: [{ kty: "oct", kid: "h" }] }), { status: 200 }),
    ];
    for (const r of bad) {
      resetSupabaseJwksSharedCacheForTests();
      fetchMock.mockResolvedValueOnce(r);
      expect(await getSupabaseJwksShared()).toBeUndefined();
    }
    expect(h.store.size).toBe(0);
    expect(parseSupabaseJwks(null)).toBeNull();
    // 실패 직후 같은 서버 — 다시 받지 않는다
    const n = fetchMock.mock.calls.length;
    expect(await getSupabaseJwksShared()).toBeUndefined();
    expect(fetchMock.mock.calls.length).toBe(n);
    // 60초 뒤 다시 시도
    const { jwk } = await makeEcKey("k9");
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }));
    expect(await getSupabaseJwksShared(Date.now() + 61_000)).toEqual([jwk]);
  });

  it("공유 기억이 600초 넘은 옛 값을 주면(stale-while-revalidate) 쓰지 않는다 = 폐기 키 상한 600초", async () => {
    const { jwk } = await makeEcKey("old");
    h.store.set(`supabase-jwks-shared:v2|${SUPABASE_URL}`, { fetchedAt: Date.now() - 600_001, keys: [jwk] });
    expect(await withSharedSupabaseJwks()).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    // 599초 된 값은 쓰고, 서버 메모리도 받은 시각 기준 600초에서 끝난다
    resetSupabaseJwksSharedCacheForTests();
    const t = Date.now();
    h.store.set(`supabase-jwks-shared:v2|${SUPABASE_URL}`, { fetchedAt: t - 599_000, keys: [jwk] });
    expect(await getSupabaseJwksShared(t)).toEqual([jwk]);
    h.store.clear();
    fetchMock.mockResolvedValueOnce(new Response("x", { status: 500 }));
    expect(await getSupabaseJwksShared(t + 1_000)).toBeUndefined();
  });

  it("라이브러리: 넘긴 키로 검증(네트워크 0) · 넘긴 묶음에 kid 가 없으면 지금처럼 직접 받아 와 검증(키 교체 안전)", async () => {
    const oldKey = await makeEcKey("old");
    const newKey = await makeEcKey("new");
    const libFetch = vi.fn(async (url: string) => {
      if (String(url).endsWith("/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [oldKey.jwk, newKey.jwk] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("{}", { status: 404 });
    });
    const sb = createClient(SUPABASE_URL, "anon", {
      auth: { persistSession: false, autoRefreshToken: false, storageKey: `t-${Math.random()}` },
      global: { fetch: libFetch as unknown as typeof fetch },
    });
    const exp = Math.floor(Date.now() / 1000) + 600;

    const tokOld = await signEs256(oldKey.privateKey, "old", { sub: "u1", exp, role: "authenticated" });
    const a = await sb.auth.getClaims(tokOld, { jwks: { keys: [oldKey.jwk as never] } });
    expect(a.error).toBeNull();
    expect((a.data?.claims as { sub?: string }).sub).toBe("u1");
    expect(libFetch).not.toHaveBeenCalled();

    const tokNew = await signEs256(newKey.privateKey, "new", { sub: "u2", exp, role: "authenticated" });
    const b = await sb.auth.getClaims(tokNew, { jwks: { keys: [oldKey.jwk as never] } });
    expect(b.error).toBeNull();
    expect((b.data?.claims as { sub?: string }).sub).toBe("u2");
    expect(libFetch).toHaveBeenCalledTimes(1);

    // 서명이 틀리면 넘긴 키로도 거절 (검증 의미 불변)
    const forged = `${tokOld.split(".").slice(0, 2).join(".")}.${tokNew.split(".")[2]}`;
    const c = await sb.auth.getClaims(forged, { jwks: { keys: [oldKey.jwk as never] } });
    expect(c.error).not.toBeNull();

    // 만료 검사 불변 — allowExpired 없이 만료 토큰은 거절
    const tokExpired = await signEs256(oldKey.privateKey, "old", { sub: "u1", exp: Math.floor(Date.now() / 1000) - 10 });
    // (라이브러리는 만료를 결과 오류가 아니라 예외로 던진다 — 키 없이 부를 때와 같다)
    const expiredOutcome = await sb.auth
      .getClaims(tokExpired, { jwks: { keys: [oldKey.jwk as never] } })
      .then((r) => (r.error ? "error" : "ok"), () => "thrown");
    expect(expiredOutcome).not.toBe("ok");
  });
});

describe("getClaims 를 부르는 서버 코드 = 공유 키를 넘기는 코드 (소스 검사)", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
  /** proxy 에서만 도는 3곳 — 빌드 묶음 우선(Auth Amendment 2026-12-05 (2)) */
  const PROXY_CALLERS = [
    "lib/auth/enforce-api-member-mutation-policy.ts",
    "lib/auth/member-token-claims.ts",
    "lib/auth/resolve-proxy-auth-from-supabase.ts",
  ];
  /** 라우트 핸들러(함수 지역) 2곳 — 공유 기억(600초 상한)만 */
  const ROUTE_CALLERS = ["lib/auth/resolve-route-handler-user-id.ts", "lib/auth/server-guards.ts"];
  it("5곳 모두 키를 넘기고, 인자 없는 getClaims() 호출은 남지 않는다 · proxy 3곳만 빌드 묶음", () => {
    for (const f of PROXY_CALLERS) {
      const src = read(f);
      expect(src, f).toContain("await withProxySupabaseJwks(");
      expect(src, f).not.toContain("withSharedSupabaseJwks(");
      expect(src, f).not.toMatch(/await\s+\w+\.auth\.getClaims\(\)/);
    }
    for (const f of ROUTE_CALLERS) {
      const src = read(f);
      expect(src, f).toContain("await withSharedSupabaseJwks(");
      expect(src, f).not.toContain("withProxySupabaseJwks");
      expect(src, f).not.toMatch(/await\s+\w+\.auth\.getClaims\(\)/);
    }
    expect(read("lib/auth/enforce-api-member-mutation-policy.ts")).toContain("withProxySupabaseJwks({ allowExpired: true })");
  });
});
