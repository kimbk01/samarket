import { createRequire } from "node:module";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 2026-12-05 proxy 로그인 공개 키 빌드 묶음 (재감사 D2 · Auth Amendment 2026-12-05 (2)).
 * - 빌드 때 받은 공개 키(72시간 안)가 있으면 proxy 는 네트워크 없이 그 키로 확인
 * - 72시간 지남·미래 시각·모양 틀림·대칭 키만·빈 값 → 쓰지 않음(지금 경로)
 * - 묶음에 토큰의 kid 가 없으면(키 교체) 라이브러리가 직접 받아 확인 · 위조·만료 토큰은 거절
 * - 빌드 스크립트는 실패해도 빌드를 멈추지 않고 "" 를 돌려준다
 */
const h = vi.hoisted(() => ({ broken: true }));
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>) => async () => {
    if (h.broken) throw new Error("Invariant: incrementalCache missing in unstable_cache");
    return fn();
  },
  revalidateTag: () => undefined,
}));

import {
  parseSupabaseJwksBuildPin,
  resetSupabaseJwksSharedCacheForTests,
  SUPABASE_JWKS_BUILD_PIN_MAX_AGE_MS,
  withProxySupabaseJwks,
} from "@/lib/auth/supabase-jwks-shared-cache";

const requireCjs = createRequire(import.meta.url);
const { resolveSupabaseJwksBuildPin } = requireCjs("../../../scripts/build/supabase-jwks-build-pin.cjs") as {
  resolveSupabaseJwksBuildPin: (env: Record<string, string | undefined>, fetchImpl?: unknown, nowMs?: number) => Promise<string>;
};

const SUPABASE_URL = "https://example-ref.supabase.co";
const NOW = 1_800_000_000_000;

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
const pin = (pinnedAt: number, keys: unknown) => JSON.stringify({ pinnedAt, keys });

describe("parseSupabaseJwksBuildPin", () => {
  const ec = { kty: "EC", kid: "k1", crv: "P-256", x: "x", y: "y", key_ops: ["verify"] };
  it("72시간 안 · 비대칭 키 → 키 묶음", () => {
    expect(parseSupabaseJwksBuildPin(pin(NOW - 1000, [ec]), NOW)).toEqual([ec]);
    expect(parseSupabaseJwksBuildPin(pin(NOW - SUPABASE_JWKS_BUILD_PIN_MAX_AGE_MS + 1, [ec]), NOW)).toEqual([ec]);
  });
  it("72시간 지남 · 5분 넘는 미래 → 쓰지 않음", () => {
    expect(parseSupabaseJwksBuildPin(pin(NOW - SUPABASE_JWKS_BUILD_PIN_MAX_AGE_MS, [ec]), NOW)).toBeUndefined();
    expect(parseSupabaseJwksBuildPin(pin(NOW + 5 * 60 * 1000 + 1, [ec]), NOW)).toBeUndefined();
    expect(parseSupabaseJwksBuildPin(pin(NOW + 60 * 1000, [ec]), NOW)).toEqual([ec]);
  });
  it("빈 값 · 모양 틀림 · 대칭 키만 · 시각 없음 → 쓰지 않음", () => {
    for (const raw of [undefined, "", "  ", "{", "null", "[]", JSON.stringify({ keys: [ec] }), pin(NaN, [ec]), pin(NOW, []), pin(NOW, [{ kty: "oct", kid: "s", k: "secret" }]), pin(NOW, "x")]) {
      expect(parseSupabaseJwksBuildPin(raw, NOW), String(raw)).toBeUndefined();
    }
  });
});

describe("withProxySupabaseJwks", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    resetSupabaseJwksSharedCacheForTests();
    h.broken = true;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("묶음 있음 → 네트워크 0 · allowExpired 유지", async () => {
    const { jwk } = await makeEcKey("k1");
    vi.stubEnv("SUPABASE_JWKS_BUILD_PIN", pin(Date.now() - 1000, [jwk]));
    expect(await withProxySupabaseJwks({ allowExpired: true })).toEqual({ allowExpired: true, jwks: { keys: [jwk] } });
    expect(await withProxySupabaseJwks()).toEqual({ jwks: { keys: [jwk] } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("묶음 없음·오래됨 → 지금 경로 그대로 (proxy: 공유 기억 없음 → 키 없이 = 라이브러리가 받음 · 함수 지역: 공유 키)", async () => {
    const { jwk } = await makeEcKey("k1");
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ keys: [jwk] }), { status: 200 }));
    vi.stubEnv("SUPABASE_JWKS_BUILD_PIN", pin(Date.now() - SUPABASE_JWKS_BUILD_PIN_MAX_AGE_MS - 1, [jwk]));
    expect(await withProxySupabaseJwks({ allowExpired: true })).toEqual({ allowExpired: true });
    expect(fetchMock).not.toHaveBeenCalled();
    resetSupabaseJwksSharedCacheForTests();
    h.broken = false;
    vi.stubEnv("SUPABASE_JWKS_BUILD_PIN", "");
    expect(await withProxySupabaseJwks()).toEqual({ jwks: { keys: [jwk] } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("실제 서명: 묶음 키 토큰 통과(네트워크 0) · 새 kid 는 라이브러리가 받아 통과 · 위조·만료 거절", async () => {
    const oldKey = await makeEcKey("old");
    const newKey = await makeEcKey("new");
    vi.stubEnv("SUPABASE_JWKS_BUILD_PIN", pin(Date.now() - 1000, [oldKey.jwk]));
    const libFetch = vi.fn(async (url: string | URL) => {
      if (String(url).endsWith("/auth/v1/.well-known/jwks.json")) {
        return new Response(JSON.stringify({ keys: [oldKey.jwk, newKey.jwk] }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    });
    const sb = createClient(SUPABASE_URL, "anon", {
      auth: { persistSession: false, autoRefreshToken: false, storageKey: `t-${Math.random()}` },
      global: { fetch: libFetch as unknown as typeof fetch },
    });
    const exp = Math.floor(Date.now() / 1000) + 600;
    const opts = (await withProxySupabaseJwks()) as { jwks: { keys: never[] } };

    const tokOld = await signEs256(oldKey.privateKey, "old", { sub: "u1", exp, role: "authenticated" });
    const a = await sb.auth.getClaims(tokOld, opts);
    expect(a.data?.claims.sub).toBe("u1");
    expect(libFetch).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    const tokNew = await signEs256(newKey.privateKey, "new", { sub: "u2", exp, role: "authenticated" });
    const b = await sb.auth.getClaims(tokNew, opts);
    expect(b.data?.claims.sub).toBe("u2");
    expect(libFetch).toHaveBeenCalled();

    const forged = await signEs256(newKey.privateKey, "old", { sub: "evil", exp, role: "authenticated" });
    const c = await sb.auth.getClaims(forged, opts);
    expect(c.data).toBeNull();
    expect(c.error).toBeTruthy();

    const tokExpired = await signEs256(oldKey.privateKey, "old", { sub: "u1", exp: Math.floor(Date.now() / 1000) - 60, role: "authenticated" });
    const d = await sb.auth.getClaims(tokExpired, opts).catch((e: unknown) => ({ data: null, error: e }));
    expect(d.data).toBeNull();
  });
});

describe("빌드 스크립트 resolveSupabaseJwksBuildPin", () => {
  const env = { NEXT_PUBLIC_SUPABASE_URL: `${SUPABASE_URL}/`, NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" };
  const ec = { kty: "EC", kid: "k1", crv: "P-256", x: "x", y: "y" };
  it("성공 → 비대칭 키만 · 받은 시각 포함 · 주소·apikey", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ keys: [ec, { kty: "oct", kid: "s", k: "secret" }, { kty: "EC" }] }), { status: 200 }));
    const out = await resolveSupabaseJwksBuildPin(env, f, NOW);
    expect(JSON.parse(out)).toEqual({ pinnedAt: NOW, keys: [ec] });
    const call = f.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(call[0]).toBe(`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`);
    expect(call[1].headers.apikey).toBe("anon");
    expect(parseSupabaseJwksBuildPin(out, NOW + 1000)).toEqual([ec]);
  });
  it("환경값 없음 · HTTP 오류 · 예외 · 빈 키 · 대칭 키만 → \"\"", async () => {
    const ok = vi.fn();
    expect(await resolveSupabaseJwksBuildPin({}, ok, NOW)).toBe("");
    expect(await resolveSupabaseJwksBuildPin({ NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL }, ok, NOW)).toBe("");
    expect(ok).not.toHaveBeenCalled();
    expect(await resolveSupabaseJwksBuildPin(env, async () => new Response("x", { status: 500 }), NOW)).toBe("");
    expect(await resolveSupabaseJwksBuildPin(env, async () => { throw new Error("net"); }, NOW)).toBe("");
    expect(await resolveSupabaseJwksBuildPin(env, async () => new Response("not json", { status: 200 }), NOW)).toBe("");
    expect(await resolveSupabaseJwksBuildPin(env, async () => new Response(JSON.stringify({ keys: [] }), { status: 200 }), NOW)).toBe("");
    expect(await resolveSupabaseJwksBuildPin(env, async () => new Response(JSON.stringify({ keys: [{ kty: "oct", kid: "s" }] }), { status: 200 }), NOW)).toBe("");
  });
  it("시간 초과 → 5초에 끊고 \"\"", async () => {
    vi.useFakeTimers();
    try {
      const hang = (_u: string, init: { signal: AbortSignal }) =>
        new Promise<Response>((_r, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
      const p = resolveSupabaseJwksBuildPin(env, hang, NOW);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await p).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("next.config.js → env.SUPABASE_JWKS_BUILD_PIN (운영 빌드에서만 채움)", () => {
  const load = requireCjs("../../../next.config.js") as (phase: string) => Promise<{ env?: Record<string, string> }>;
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  it("운영 빌드 → 받은 묶음을 그 이름으로 넣고 런타임이 읽음 · 개발 → \"\" (받지 않음)", async () => {
    const ec = { kty: "EC", kid: "k1", crv: "P-256", x: "x", y: "y" };
    const f = vi.fn(async () => new Response(JSON.stringify({ keys: [ec] }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    const dev = await load("phase-development-server");
    expect(dev.env?.SUPABASE_JWKS_BUILD_PIN).toBe("");
    expect(f).not.toHaveBeenCalled();
    const prod = await load("phase-production-build");
    expect(f).toHaveBeenCalledTimes(1);
    expect(parseSupabaseJwksBuildPin(prod.env?.SUPABASE_JWKS_BUILD_PIN, Date.now())).toEqual([ec]);
  });
});

describe("proxy 전용 3곳(과 그것을 쓰는 proxy 쪽 2곳)은 proxy 쪽 코드만 가져다 씀 (가져오기 그래프 검사)", () => {
  it("app/·components/·lib/ 안에서 3곳을 import 하는 파일 = 허용 목록뿐", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join, relative } = await import("node:path");
    const root = process.cwd();
    const targets = [
      "enforce-api-member-mutation-policy",
      "member-token-claims",
      "resolve-proxy-auth-from-supabase",
      "enforce-api-member-read-policy",
      "proxy-signup-gate",
    ];
    const allowed = new Set([
      "proxy.ts",
      "lib/auth/enforce-api-member-mutation-policy.ts",
      "lib/auth/enforce-api-member-read-policy.ts",
      "lib/auth/proxy-signup-gate.ts",
    ]);
    const importers: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === "__tests__" || name.startsWith(".")) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|js|mjs)$/.test(name)) {
          const src = readFileSync(p, "utf8");
          if (targets.some((t) => new RegExp(`from\\s+["'][^"']*/${t}["']|import\\(["'][^"']*/${t}["']\\)`).test(src))) {
            importers.push(relative(root, p));
          }
        }
      }
    };
    for (const d of ["app", "components", "lib"]) walk(join(root, d));
    if (/member-token-claims|resolve-proxy-auth-from-supabase|enforce-api-member-(read|mutation)-policy|proxy-signup-gate/.test(readFileSync(join(root, "proxy.ts"), "utf8"))) importers.push("proxy.ts");
    for (const f of importers) expect(allowed.has(f), `${f} 가 proxy 전용 파일을 가져다 씀`).toBe(true);
    expect(importers.length).toBeGreaterThan(0);
  });
});
