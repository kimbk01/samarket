import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 2026-12-05 필수 약관 버전 서버 공유 기억 (설계 request-overhead-shared-cache-design-2026-12-04 §4-2 · Auth Amendment 2026-12-05).
 * - 공유 기억 값이 있으면 서버 한 대 기억이 비어도 DB 를 다시 읽지 않는다
 * - `next_change_at` 이 지나면 공유 값을 쓰지 않고 다시 읽는다(+ 태그 지움) — 시행 시각 반영이 늦어지지 않음
 * - `next_change_at` 이 30초 안이면 서버 한 대 기억도 그 시각에 끝난다
 * - 예전 DB 함수(키 없음)·RPC 오류는 공유 기억에 넣지 않는다 → 지금 동작
 * - 공유 기억 자체가 실패(요청 밖)하면 지금 경로
 * - 약관 저장 라우트 2곳 = `app_legal_documents` 를 쓰는 파일 전부, 모두 저장 뒤 기억 지우기
 */
const h = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  sharedBroken: false,
  revalidated: [] as string[],
  rpcCalls: 0,
  rpcResult: { data: null as unknown, error: null as unknown },
}));

vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>, keyParts: string[]) => async () => {
    if (h.sharedBroken) throw new Error("Invariant: incrementalCache missing in unstable_cache");
    const key = keyParts.join("|");
    if (h.store.has(key)) return h.store.get(key);
    const v = await fn(); // throw → 저장 안 됨 (Next 와 같음)
    h.store.set(key, v);
    return v;
  },
  revalidateTag: (tag: string) => {
    h.revalidated.push(tag);
    h.store.clear();
  },
}));

vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: () => ({
    rpc: async () => {
      h.rpcCalls += 1;
      return h.rpcResult;
    },
    from: () => {
      const q = { select: () => q, eq: () => q, in: async () => ({ data: [], error: { message: "x" } }) };
      return q;
    },
  }),
}));

import {
  REQUIRED_CONSENT_VERSIONS_SHARED_TAG,
  clearRequiredConsentVersionsCache,
  clearRequiredConsentVersionsCacheAfterCommit,
  parseRequiredConsentNextChangeAt,
  resetRequiredConsentVersionsStateForTests,
  resolveRequiredConsentVersionsStrict,
} from "@/lib/legal/resolve-required-consent-versions";

const T0 = Date.parse("2026-12-05T00:00:00Z");

function rpc(extra: Record<string, unknown> = {}) {
  return {
    data: { basis: "version", terms: "t1", privacy: "p1", terms_accepted: ["t1"], privacy_accepted: ["p1"], ...extra },
    error: null,
  };
}

describe("required consent versions — shared cache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    resetRequiredConsentVersionsStateForTests();
    h.store.clear();
    h.sharedBroken = false;
    h.revalidated = [];
    h.rpcCalls = 0;
    h.rpcResult = rpc({ next_change_at: null });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("공유 기억 값이 있으면 서버 기억이 끝나도(30초 뒤) DB 를 다시 읽지 않는다", async () => {
    const a = await resolveRequiredConsentVersionsStrict();
    expect(a.termsVersion).toBe("t1");
    expect(h.rpcCalls).toBe(1);
    vi.setSystemTime(T0 + 31_000);
    const b = await resolveRequiredConsentVersionsStrict();
    expect(b).toEqual(a);
    expect(h.rpcCalls).toBe(1);
  });

  it("next_change_at 이 지나면 공유 값을 버리고 다시 읽는다 + 태그 지움", async () => {
    h.rpcResult = rpc({ next_change_at: new Date(T0 + 10_000).toISOString() });
    await resolveRequiredConsentVersionsStrict();
    expect(h.rpcCalls).toBe(1);
    // 시행 시각 지남 → 새 판
    h.rpcResult = rpc({ terms: "t2", terms_accepted: ["t2"], next_change_at: null });
    vi.setSystemTime(T0 + 10_001);
    const v = await resolveRequiredConsentVersionsStrict();
    expect(v.termsVersion).toBe("t2");
    expect(h.revalidated).toContain(REQUIRED_CONSENT_VERSIONS_SHARED_TAG);
  });

  it("next_change_at 이 30초 안이면 서버 한 대 기억도 그 시각에 끝난다", async () => {
    h.rpcResult = rpc({ next_change_at: new Date(T0 + 5_000).toISOString() });
    await resolveRequiredConsentVersionsStrict();
    vi.setSystemTime(T0 + 4_999);
    await resolveRequiredConsentVersionsStrict();
    expect(h.rpcCalls).toBe(1);
    h.rpcResult = rpc({ terms: "t3", terms_accepted: ["t3"], next_change_at: null });
    vi.setSystemTime(T0 + 5_000);
    expect((await resolveRequiredConsentVersionsStrict()).termsVersion).toBe("t3");
  });

  it("예전 DB 함수(next_change_at 키 없음)는 공유 기억에 넣지 않는다 → 30초마다 다시 읽음(지금 동작)", async () => {
    h.rpcResult = rpc();
    await resolveRequiredConsentVersionsStrict();
    expect(h.store.size).toBe(0);
    const n = h.rpcCalls;
    vi.setSystemTime(T0 + 31_000);
    await resolveRequiredConsentVersionsStrict();
    expect(h.rpcCalls).toBeGreaterThan(n);
  });

  it("RPC 오류는 기억하지 않는다 — 문서 경로도 실패하면 lastGood, 처음이면 strict 실패(닫힘)", async () => {
    h.rpcResult = { data: null, error: { message: "boom" } };
    await expect(resolveRequiredConsentVersionsStrict()).rejects.toThrow("required_consent_versions_unavailable");
    expect(h.store.size).toBe(0);
  });

  it("공유 기억 자체가 실패하면 지금 경로(DB 함수 직접)", async () => {
    h.sharedBroken = true;
    const v = await resolveRequiredConsentVersionsStrict();
    expect(v.termsVersion).toBe("t1");
    expect(h.rpcCalls).toBe(1);
  });

  it("clearRequiredConsentVersionsCache → 서버 기억 + 공유 태그 지움", async () => {
    await resolveRequiredConsentVersionsStrict();
    clearRequiredConsentVersionsCache();
    expect(h.revalidated).toEqual([REQUIRED_CONSENT_VERSIONS_SHARED_TAG]);
    h.rpcResult = rpc({ terms: "t9", terms_accepted: ["t9"], next_change_at: null });
    expect((await resolveRequiredConsentVersionsStrict()).termsVersion).toBe("t9");
  });

  it("저장 뒤 지우기: 서버 한 대 기억은 바로, 공유 태그는 기다린 뒤 (저장 직전 다시 읽기 경쟁 차단)", async () => {
    await resolveRequiredConsentVersionsStrict();
    const p = clearRequiredConsentVersionsCacheAfterCommit(1_500);
    expect(h.revalidated).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_499);
    expect(h.revalidated).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(h.revalidated).toEqual([REQUIRED_CONSENT_VERSIONS_SHARED_TAG]);
  });

  it("next_change_at 해석", () => {
    expect(parseRequiredConsentNextChangeAt({})).toBeUndefined();
    expect(parseRequiredConsentNextChangeAt({ next_change_at: null })).toBeNull();
    expect(parseRequiredConsentNextChangeAt({ next_change_at: "x" })).toBeUndefined();
    expect(parseRequiredConsentNextChangeAt({ next_change_at: 1 })).toBeUndefined();
    expect(parseRequiredConsentNextChangeAt({ next_change_at: "2026-12-05T00:00:00+00:00" })).toBe(T0);
  });
});

describe("약관 저장 지점 = 기억 지우기 지점 (소스 검사)", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
  const WRITERS = ["app/api/admin/app-legal-documents/route.ts", "app/api/admin/app-legal-documents/[id]/route.ts"];

  it("app_legal_documents 를 insert/update/upsert/delete 하는 라우트는 이 2곳뿐이고 모두 저장 뒤 지운다", () => {
    for (const f of WRITERS) {
      const src = read(f);
      expect(src).toMatch(/\.(insert|update)\(/);
      expect(src).toContain("await clearRequiredConsentVersionsCacheAfterCommit()");
    }
    // 읽기 전용 공개 라우트는 쓰지 않는다
    expect(read("app/api/legal/[kind]/route.ts")).not.toMatch(/\.(insert|update|upsert|delete)\(/);
  });

  it("DB 마이그레이션이 next_change_at 키를 더한다", () => {
    const sql = read("supabase/migrations/20271205120000_required_consent_versions_next_change_at.sql");
    expect(sql).toContain("'next_change_at'");
    expect(sql).toContain("d.effective_at > now()");
  });
});
