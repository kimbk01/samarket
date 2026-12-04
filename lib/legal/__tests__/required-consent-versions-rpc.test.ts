import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 순서 2 — 필수 약관 버전은 `required_consent_versions` 1회(본문 안 읽음).
 * 호출 실패·예외 → 문서 읽기 경로 (재감사 2026-12-04: 언어 무관 게시 문서 → 같은 규칙의 TS 사본 판정 —
 * 개정 유형 열이 없는 예전 DB 만 한국어 문서 읽기). 버전 없음 → STORE_* fallback (기존과 같음).
 */
const h = vi.hoisted(() => ({
  rpc: null as null | ((name: string, args: unknown) => Promise<unknown>),
  legacyCalls: 0,
  docsCalls: 0,
  docs: { data: [] as unknown[] | null, error: null as { message: string } | null },
}));

vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: () =>
    h.rpc
      ? {
          rpc: h.rpc,
          from: () => {
            const q = {
              select: () => q,
              eq: () => q,
              in: async () => {
                h.docsCalls += 1;
                return h.docs;
              },
            };
            return q;
          },
        }
      : {},
}));
vi.mock("@/lib/legal/load-published-legal-document", () => ({
  loadPublishedAppLegalDocumentResult: vi.fn(async (kind: string) => {
    h.legacyCalls += 1;
    return { ok: true, row: { version: kind === "terms" ? "legacy-t" : "legacy-p" } };
  }),
}));

import { STORE_PRIVACY_VERSION, STORE_TERMS_VERSION } from "@/lib/auth/store-member-policy";
import {
  resetRequiredConsentVersionsStateForTests,
  resolveRequiredConsentVersionsStrict,
} from "@/lib/legal/resolve-required-consent-versions";

describe("required consent versions via RPC", () => {
  beforeEach(() => {
    resetRequiredConsentVersionsStateForTests();
    h.legacyCalls = 0;
    h.docsCalls = 0;
    h.rpc = null;
    h.docs = {
      data: [
        { kind: "terms", locale: "en", version: "doc-t", status: "published", effective_at: null, published_at: null, consent_requirement: "reconsent" },
        { kind: "privacy", locale: "ko", version: "doc-p", status: "published", effective_at: null, published_at: null, consent_requirement: "reconsent" },
      ],
      error: null,
    };
  });

  it("RPC 1회 · 문서 읽기 0 · ko 로 호출", async () => {
    const calls: unknown[] = [];
    h.rpc = async (name, args) => {
      calls.push([name, args]);
      return { data: { terms: "2026-10-01", privacy: "2026-10-02" }, error: null };
    };
    const v = await resolveRequiredConsentVersionsStrict();
    expect(v).toEqual({ termsVersion: "2026-10-01", privacyVersion: "2026-10-02", source: "cms" });
    expect(calls).toEqual([["required_consent_versions", { p_locale: "ko" }]]);
    expect(h.legacyCalls).toBe(0);
  });

  it("게시 문서 없음(null) → STORE_* fallback (기존과 같음)", async () => {
    h.rpc = async () => ({ data: { terms: null, privacy: "p1" }, error: null });
    const v = await resolveRequiredConsentVersionsStrict();
    expect(v).toEqual({ termsVersion: STORE_TERMS_VERSION, privacyVersion: "p1", source: "fallback" });
  });

  it("RPC 오류 → 언어 무관 게시 문서 읽기(같은 규칙) · 한국어 문서 읽기 0", async () => {
    h.rpc = async () => ({ data: null, error: { message: "boom" } });
    const v = await resolveRequiredConsentVersionsStrict();
    expect(v).toEqual({
      termsVersion: "doc-t",
      privacyVersion: "doc-p",
      source: "cms",
      acceptedTermsVersions: ["doc-t"],
      acceptedPrivacyVersions: ["doc-p"],
    });
    expect(h.docsCalls).toBe(1);
    expect(h.legacyCalls).toBe(0);
  });

  it("RPC 예외 → 언어 무관 게시 문서 읽기", async () => {
    h.rpc = async () => {
      throw new Error("network");
    };
    const v = await resolveRequiredConsentVersionsStrict();
    expect(v.termsVersion).toBe("doc-t");
    expect(h.legacyCalls).toBe(0);
  });

  it("개정 유형 열이 없는 예전 DB 만 → 기존 한국어 문서 읽기", async () => {
    h.rpc = async () => ({ data: null, error: { message: "boom" } });
    h.docs = { data: null, error: { message: 'column app_legal_documents.consent_requirement does not exist' } };
    const v = await resolveRequiredConsentVersionsStrict();
    expect(v).toEqual({ termsVersion: "legacy-t", privacyVersion: "legacy-p", source: "cms" });
    expect(h.legacyCalls).toBe(2);
  });

  it("fallback 상수 확인", () => {
    expect(STORE_PRIVACY_VERSION).toBeTruthy();
  });
});
