/**
 * 어드민 감사 마무리 R3 (PR7 · 결정 14) — 약관 재동의는 언어와 무관하게 버전 번호 기준.
 * docs/audit/admin-full-audit-2026-12-03.md §15-3.
 *
 * - 게시: 모든 언어의 이용약관·개인정보는 개정 유형(재동의 / 공지만) 필수 — 서버도 없으면 400.
 * - 판정: 종류별로 언어 무관 최신 판(같은 번호 ko·en = 같은 판), 다시 동의 기준 = 최신 「재동의」 판.
 * - 예전 DB 함수(ko 만 보는 결과 모양)도 그대로 받는다.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const h = vi.hoisted(() => ({
  rpcData: null as unknown,
  inserted: [] as Record<string, unknown>[],
  /** 같은 종류·번호의 다른 언어 문서 (형제) 조회 결과 */
  siblings: [] as Record<string, unknown>[],
  /** insert 가 돌려줄 DB 오류 (트리거 예외 등) */
  insertError: null as Record<string, unknown> | null,
  /** RPC 실패 대체 경로 — 종류별 게시 문서 전체(언어 무관) 조회 결과 */
  docs: [] as Record<string, unknown>[],
  docsError: null as Record<string, unknown> | null,
}));

vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: async () => ({ ok: true, userId: "admin-1" }),
}));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" } }),
}));
vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: async () => undefined }));
vi.mock("@/lib/i18n/admin-server-language", () => ({
  adminServerText: async (key: string) => key,
}));
vi.mock("@/lib/legal/load-published-legal-document", () => ({
  loadPublishedAppLegalDocumentResult: async () => ({ ok: false, reason: "read_failed" }),
}));
vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: () => ({
    rpc: async () => ({ data: h.rpcData, error: null }),
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        h.inserted.push(row);
        return {
          select: () => ({
            single: async () =>
              h.insertError ? { data: null, error: h.insertError } : { data: { id: "new-1", ...row }, error: null },
          }),
        };
      },
      select: () => {
        const filters: Record<string, unknown> = {};
        const q = {
          in: async (col: string) =>
            col === "kind"
              ? { data: h.docsError ? null : h.docs.filter((r) => r.status === filters.status), error: h.docsError }
              : { data: [], error: null },
          eq: (col: string, val: unknown) => {
            filters[col] = val;
            return q;
          },
          neq: (col: string, val: unknown) => {
            filters[`!${col}`] = val;
            return q;
          },
          not: () => q,
          then: (resolve: (v: unknown) => void) =>
            resolve({
              data: h.siblings.filter(
                (r) => r.kind === filters.kind && r.version === filters.version && r.locale !== filters["!locale"],
              ),
              error: null,
            }),
        };
        return q;
      },
    }),
  }),
}));

import { hasStoreTermsConsent } from "@/lib/auth/store-member-policy";
import { evaluateLegalDocumentPatch } from "@/lib/legal/app-legal-document-edit-policy";
import type { AppLegalDocumentRow } from "@/lib/legal/app-legal-documents";
import { resolveConsentVersionBasis } from "@/lib/legal/consent-version-basis";
import {
  resetRequiredConsentVersionsStateForTests,
  resolveRequiredConsentVersionsStrict,
} from "@/lib/legal/resolve-required-consent-versions";

const NOW = Date.parse("2026-12-04T00:00:00Z");

function doc(o: Partial<AppLegalDocumentRow> & { id: string; version: string }): AppLegalDocumentRow {
  return {
    kind: "terms",
    locale: "ko",
    title: "t",
    body: "b",
    status: "published",
    effective_at: "2026-10-01T00:00:00Z",
    published_at: "2026-10-01T00:00:00Z",
    created_at: "",
    updated_at: "",
    consent_requirement: "reconsent",
    ...o,
  } as AppLegalDocumentRow;
}

/** 버전 판정 결과로 회원 기록(버전 문자열만)을 본다 — 화면·API 가 쓰는 같은 함수. */
function memberOk(memberTermsVersion: string, docs: AppLegalDocumentRow[]): boolean {
  const basis = resolveConsentVersionBasis(docs, NOW);
  const terms = basis.terms!;
  return hasStoreTermsConsent(
    {
      terms_accepted_at: "2026-10-02T00:00:00Z",
      terms_version: memberTermsVersion,
      privacy_accepted_at: "2026-10-02T00:00:00Z",
      privacy_version: "p1",
    },
    {
      termsVersion: terms.currentVersion,
      privacyVersion: "p1",
      acceptedTermsVersions: terms.acceptedVersions,
      acceptedPrivacyVersions: ["p1"],
    },
  );
}

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

beforeEach(() => {
  h.rpcData = null;
  h.inserted = [];
  h.siblings = [];
  h.insertError = null;
  h.docs = [];
  h.docsError = null;
  resetRequiredConsentVersionsStateForTests();
});

describe("R3 게시 — 모든 언어에서 개정 유형 필수", () => {
  it("영어 이용약관 게시(POST)에 개정 유형이 없으면 400", async () => {
    const { POST } = await import("@/app/api/admin/app-legal-documents/route");
    const res = await POST(
      new NextRequest(new URL("/api/admin/app-legal-documents", "http://localhost"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "terms", locale: "en", title: "T", body: "B", version: "v2", status: "published", confirm: true }),
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("consent_requirement_required");
    expect(h.inserted).toHaveLength(0);
  });

  it("영어 게시에 고른 개정 유형이 그대로 저장된다 (POST)", async () => {
    const { POST } = await import("@/app/api/admin/app-legal-documents/route");
    const res = await POST(
      new NextRequest(new URL("/api/admin/app-legal-documents", "http://localhost"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "privacy",
          locale: "en",
          title: "T",
          body: "B",
          version: "v2",
          status: "published",
          confirm: true,
          consentRequirement: "notice",
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(h.inserted[0]?.consent_requirement).toBe("notice");
  });

  it("같은 번호의 다른 언어 문서와 개정 유형이 다르면 409 consent_requirement_mismatch (POST)", async () => {
    h.siblings = [{ kind: "privacy", locale: "ko", version: "v2", consent_requirement: "notice", published_at: "2026-11-01T00:00:00Z" }];
    const { POST } = await import("@/app/api/admin/app-legal-documents/route");
    const send = (consentRequirement: string) =>
      POST(
        new NextRequest(new URL("/api/admin/app-legal-documents", "http://localhost"), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "privacy", locale: "en", title: "T", body: "B", version: "v2", status: "published", confirm: true, consentRequirement }),
        }),
      );
    const bad = await send("reconsent");
    expect(bad.status).toBe(409);
    expect((await bad.json()).error).toBe("consent_requirement_mismatch");
    expect(h.inserted).toHaveLength(0);
    const ok = await send("notice");
    expect(ok.status).toBe(200);
    expect(h.inserted[0]?.consent_requirement).toBe("notice");
  });

  it("형제 문서 판정 — 게시된 적 있는 다른 언어 같은 번호만, 유형이 다를 때만 어긋남", async () => {
    const { findLegalConsentRequirementMismatch } = await import("@/lib/legal/app-legal-document-edit-policy");
    const sib = (o: Record<string, unknown>) => ({ locale: "ko", consent_requirement: "notice", published_at: "2026-11-01T00:00:00Z", ...o });
    expect(findLegalConsentRequirementMismatch([sib({})], "reconsent")).toBe("notice");
    expect(findLegalConsentRequirementMismatch([sib({})], "notice")).toBeNull();
    expect(findLegalConsentRequirementMismatch([sib({ published_at: null })], "reconsent")).toBeNull();
    expect(findLegalConsentRequirementMismatch([], "reconsent")).toBeNull();
  });

  it("게시 화면은 같은 번호의 기존 유형을 기본값으로 (구조 확인)", () => {
    expect(read("components/admin/app/AdminAppLegalDocumentForm.tsx")).toContain("siblingConsentRequirement");
  });

  it("영어 초안 게시(PATCH 판정)도 개정 유형이 없으면 400", () => {
    const draft = doc({ id: "d", version: "v2", locale: "en", status: "draft", published_at: null });
    const d = evaluateLegalDocumentPatch(draft, { status: "published", confirm: true }, new Date(NOW).toISOString());
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.status).toBe(400);
      expect(d.error).toBe("consent_requirement_required");
    }
    const ok = evaluateLegalDocumentPatch(
      draft,
      { status: "published", confirm: true, consentRequirement: "notice" },
      new Date(NOW).toISOString(),
    );
    expect(ok.ok && ok.patch.consent_requirement).toBe("notice");
  });

  it("게시 화면은 언어로 개정 유형 선택을 가리지 않는다 (구조 확인)", () => {
    const src = read("components/admin/app/AdminAppLegalDocumentForm.tsx");
    expect(src).not.toContain("legalPublishNeedsConsentRequirement(kind, locale)");
    expect(src).not.toContain("admin_app_english_text_is_display_only_consent");
  });
});

describe("R3 판정 — 언어 무관 버전 번호", () => {
  it("ko 최신 = en 같은 번호면 재동의 없음 (같은 판)", () => {
    const docs = [
      doc({ id: "1", version: "v1" }),
      doc({ id: "2", version: "v1", locale: "en", effective_at: "2026-11-01T00:00:00Z", published_at: "2026-11-01T00:00:00Z" }),
    ];
    expect(memberOk("v1", docs)).toBe(true);
    const basis = resolveConsentVersionBasis(docs, NOW).terms!;
    expect(basis.currentVersion).toBe("v1");
    expect(basis.reconsentVersion).toBe("v1");
  });

  it("en 만 「공지만」으로 올렸으면 재동의 없음", () => {
    const docs = [
      doc({ id: "1", version: "v1" }),
      doc({ id: "2", version: "v2", locale: "en", consent_requirement: "notice", effective_at: "2026-11-01T00:00:00Z" }),
    ];
    expect(memberOk("v1", docs)).toBe(true);
    const basis = resolveConsentVersionBasis(docs, NOW).terms!;
    expect(basis.currentVersion).toBe("v2");
    expect(basis.reconsentVersion).toBe("v1");
    expect(basis.acceptedVersions).toEqual(["v2", "v1"]);
  });

  it("「재동의」 번호가 올라가면 언어와 무관하게 재동의 (en 만 올려도)", () => {
    const docs = [
      doc({ id: "1", version: "v1" }),
      doc({ id: "2", version: "v2", locale: "en", consent_requirement: "reconsent", effective_at: "2026-11-01T00:00:00Z" }),
    ];
    expect(memberOk("v1", docs)).toBe(false);
    expect(memberOk("v2", docs)).toBe(true);
    // 영어로 동의한 회원이 한국어로 바꿔도 같은 번호면 다시 묻지 않는다 (기록 = 번호만)
    const both = [...docs, doc({ id: "3", version: "v2", locale: "ko", effective_at: "2026-11-02T00:00:00Z" })];
    expect(memberOk("v2", both)).toBe(true);
  });

  it("ko 로 「재동의」 번호가 올라가도 똑같이 재동의", () => {
    const docs = [
      doc({ id: "1", version: "v1", locale: "en" }),
      doc({ id: "2", version: "v2", locale: "ko", effective_at: "2026-11-01T00:00:00Z" }),
    ];
    expect(memberOk("v1", docs)).toBe(false);
  });

  it("시행 시각 전 판·게시 중단 문서는 판정에 들어가지 않는다", () => {
    const docs = [
      doc({ id: "1", version: "v1" }),
      doc({ id: "2", version: "v2", locale: "en", effective_at: "2027-01-01T00:00:00Z" }),
      doc({ id: "3", version: "v3", locale: "ko", status: "draft", effective_at: "2026-11-01T00:00:00Z" }),
    ];
    expect(memberOk("v1", docs)).toBe(true);
    expect(resolveConsentVersionBasis(docs, NOW).terms!.currentVersion).toBe("v1");
  });

  it("운영 모양: 같은 번호에 ko 「공지만」 + en 「재동의」(예전 기본값) → 한국어 값을 따라 재동의 아님", () => {
    const docs = [
      doc({ id: "1", kind: "privacy", version: "2026-11-20-registration" }),
      doc({ id: "2", kind: "privacy", version: "2026-11-20-registration", locale: "en" }),
      doc({ id: "3", kind: "privacy", version: "2026-11-27-ads-sdk", consent_requirement: "notice", effective_at: "2026-11-27T00:00:00Z" }),
      doc({ id: "4", kind: "privacy", version: "2026-11-27-ads-sdk", locale: "en", consent_requirement: "reconsent", effective_at: "2026-11-27T00:00:00Z" }),
      doc({ id: "5", kind: "privacy", version: "2026-11-27-meta-sdk", consent_requirement: "notice", effective_at: "2026-11-28T00:00:00Z" }),
      doc({ id: "6", kind: "privacy", version: "2026-11-27-meta-sdk", locale: "en", consent_requirement: "reconsent", effective_at: "2026-11-28T00:00:00Z" }),
    ];
    const basis = resolveConsentVersionBasis(docs, NOW).privacy!;
    expect(basis.currentVersion).toBe("2026-11-27-meta-sdk");
    expect(basis.currentRequirement).toBe("notice");
    expect(basis.reconsentVersion).toBe("2026-11-20-registration");
    expect(basis.acceptedVersions).toEqual(["2026-11-27-meta-sdk", "2026-11-27-ads-sdk", "2026-11-20-registration"]);
  });

  it("ko 「재동의」 + en 「공지만」 같은 번호 → 한국어 값(재동의)", () => {
    const docs = [
      doc({ id: "1", version: "v1" }),
      doc({ id: "2", version: "v2", consent_requirement: "reconsent", effective_at: "2026-11-01T00:00:00Z" }),
      doc({ id: "3", version: "v2", locale: "en", consent_requirement: "notice", effective_at: "2026-11-01T00:00:00Z" }),
    ];
    expect(resolveConsentVersionBasis(docs, NOW).terms!.reconsentVersion).toBe("v2");
  });

  it("한국어 행이 아직 시행 전이어도 그 번호의 유형은 한국어 값", () => {
    const docs = [
      doc({ id: "1", version: "v1" }),
      doc({ id: "2", version: "v2", consent_requirement: "notice", effective_at: "2027-01-01T00:00:00Z" }),
      doc({ id: "3", version: "v2", locale: "en", consent_requirement: "reconsent", effective_at: "2026-11-01T00:00:00Z" }),
    ];
    const basis = resolveConsentVersionBasis(docs, NOW).terms!;
    expect(basis.currentVersion).toBe("v2");
    expect(basis.currentRequirement).toBe("notice");
    expect(basis.reconsentVersion).toBe("v1");
  });
});

describe("R3 DB 함수 결과 — 새 모양·예전 모양 모두 받는다", () => {
  it("예전 함수(ko 만, basis 없음) 결과 모양 그대로 판정", async () => {
    h.rpcData = { terms: "v2", privacy: "p1", terms_accepted: ["v2", "v1"], privacy_accepted: ["p1"] };
    const v = await resolveRequiredConsentVersionsStrict();
    expect(v).toEqual({
      termsVersion: "v2",
      privacyVersion: "p1",
      source: "cms",
      acceptedTermsVersions: ["v2", "v1"],
      acceptedPrivacyVersions: ["p1"],
    });
  });

  it("더 예전 함수(accepted 없음) 결과도 그대로", async () => {
    h.rpcData = { terms: "v2", privacy: "p1" };
    const v = await resolveRequiredConsentVersionsStrict();
    expect(v).toEqual({ termsVersion: "v2", privacyVersion: "p1", source: "cms" });
  });

  it("새 함수(basis=version · *_reconsent 추가) 결과도 같은 판정 값으로", async () => {
    h.rpcData = {
      basis: "version",
      terms: "v2",
      privacy: "p1",
      terms_accepted: ["v2", "v1"],
      privacy_accepted: ["p1"],
      terms_reconsent: "v1",
      privacy_reconsent: "p1",
    };
    const v = await resolveRequiredConsentVersionsStrict();
    expect(v).toEqual({
      termsVersion: "v2",
      privacyVersion: "p1",
      source: "cms",
      acceptedTermsVersions: ["v2", "v1"],
      acceptedPrivacyVersions: ["p1"],
    });
  });

  it("새 마이그레이션은 언어로 거르지 않고 버전으로 묶는다 (구조 확인)", () => {
    const file = readdirSync(join(ROOT, "supabase/migrations")).find((f) => f.endsWith("_required_consent_versions_version_basis.sql"));
    expect(file, "마이그레이션 파일").toBeTruthy();
    const sql = read(`supabase/migrations/${file}`);
    const body = sql.slice(sql.lastIndexOf("create or replace function public.required_consent_versions"));
    const head = sql.slice(0, sql.indexOf("begin;"));
    expect(body).not.toMatch(/d\.locale\s*=\s*p_locale/);
    expect(body).toMatch(/group by r\.kind, r\.version/);
    // 같은 번호에 언어별 유형이 다르면 한국어 행 값 (운영 2026-11-27-* privacy 판)
    expect(body).toContain("ko_requirement");
    const check2 = head.slice(head.indexOf("(2)"));
    expect(check2).toContain("ko_requirement");
    expect(body).toContain("'basis', 'version'");
    // 머리말: 되돌리기 SQL·적용 전 확인 SELECT
    expect(head).toContain("되돌리기");
    expect(head).toContain("적용 전 확인");
  });
});

describe("R3 동의 정책 화면", () => {
  it("언어 무관 판 기준으로 지금 판·다시 동의 기준 판을 보인다", async () => {
    const m = await import("@/lib/legal/consent-policy-current");
    const rows = m.resolveCurrentConsentRequirements(
      [
        doc({ id: "1", version: "v1" }),
        doc({ id: "2", version: "v2", locale: "en", consent_requirement: "notice", effective_at: "2026-11-01T00:00:00Z" }),
      ],
      NOW,
    );
    expect(rows.terms).toEqual({ version: "v2", consentRequirement: "notice", reconsentVersion: "v1" });
    expect(read("components/admin/app/AdminConsentPolicyPage.tsx")).toContain("admin_consent_r3_basis_note");
  });
});

describe("재감사 — TS 사본과 SQL 같게", () => {
  it("한국어 행의 개정 유형이 null 이면 SQL 처럼 묶인 행 값으로 대신한다", () => {
    const docs = [
      doc({ id: "1", version: "v1" }),
      doc({ id: "2", version: "v2", consent_requirement: null as never, effective_at: "2026-11-01T00:00:00Z" }),
      doc({ id: "3", version: "v2", locale: "en", consent_requirement: "reconsent", effective_at: "2026-11-01T00:00:00Z" }),
    ];
    const basis = resolveConsentVersionBasis(docs, NOW).terms!;
    expect(basis.currentVersion).toBe("v2");
    expect(basis.currentRequirement).toBe("reconsent");
    expect(basis.reconsentVersion).toBe("v2");
    expect(basis.acceptedVersions).toEqual(["v2"]);
  });

  it("한국어 null + 묶인 행 「공지만」 → 공지만", () => {
    const docs = [
      doc({ id: "1", version: "v1" }),
      doc({ id: "2", version: "v2", consent_requirement: null as never, effective_at: "2026-11-01T00:00:00Z" }),
      doc({ id: "3", version: "v2", locale: "en", consent_requirement: "notice", effective_at: "2026-11-01T00:00:00Z" }),
    ];
    const basis = resolveConsentVersionBasis(docs, NOW).terms!;
    expect(basis.currentRequirement).toBe("notice");
    expect(basis.acceptedVersions).toEqual(["v2", "v1"]);
  });

  it("같은 시각이면 번호를 코드값(C) 순서로 — TS 와 SQL(COLLATE \"C\") 이 같다", () => {
    const same = { effective_at: "2026-11-01T00:00:00Z", published_at: "2026-11-01T00:00:00Z", consent_requirement: "notice" as const };
    const docs = [doc({ id: "1", version: "B", ...same }), doc({ id: "2", version: "a", ...same })];
    // 코드값: "B"(0x42) < "a"(0x61) → 내림차순 첫 판 = "a"
    expect(resolveConsentVersionBasis(docs, NOW).terms!.currentVersion).toBe("a");
    const file = readdirSync(join(ROOT, "supabase/migrations")).find((f) => f.endsWith("_required_consent_versions_version_basis.sql"))!;
    const sql = read(`supabase/migrations/${file}`);
    const body = sql.slice(sql.lastIndexOf("create or replace function public.required_consent_versions"));
    expect(body).toMatch(/e\.version collate "C" desc/);
  });
});

describe("재감사 — 게시 경쟁: DB 트리거", () => {
  const file = () => readdirSync(join(ROOT, "supabase/migrations")).find((f) => f.endsWith("_required_consent_versions_version_basis.sql"))!;
  it("BEFORE INSERT OR UPDATE 트리거가 같은 종류·번호의 다른 언어 게시 문서와 개정 유형이 다르면 예외", () => {
    const sql = read(`supabase/migrations/${file()}`);
    const realBegin = sql.search(/^begin;$/m);
    const tail = sql.slice(realBegin);
    expect(tail).toMatch(/create or replace function public\.app_legal_documents_consent_requirement_guard\(\)/);
    expect(tail).toMatch(/before insert or update/i);
    expect(tail).toContain("consent_requirement_mismatch");
    expect(tail).toMatch(/is distinct from new\.consent_requirement/);
    expect(tail).toMatch(/pg_advisory_xact_lock/);
    // 기존 운영 데이터(privacy 11-27 두 판)는 검사하지 않는다 — 트리거만 만들고 기존 행 검사·수정 없음
    expect(tail).not.toMatch(/update public\.app_legal_documents/);
    const head = sql.slice(0, realBegin);
    expect(head).toMatch(/drop trigger if exists app_legal_documents_consent_requirement_guard on public\.app_legal_documents/);
    expect(head).toMatch(/drop function if exists public\.app_legal_documents_consent_requirement_guard\(\)/);
  });

  it("앱은 트리거 예외를 409 consent_requirement_mismatch 로 바꾼다 (POST)", async () => {
    h.insertError = { code: "P0001", message: "consent_requirement_mismatch", details: "notice" };
    const { POST } = await import("@/app/api/admin/app-legal-documents/route");
    const res = await POST(
      new NextRequest(new URL("/api/admin/app-legal-documents", "http://localhost"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "privacy", locale: "en", title: "T", body: "B", version: "v3", status: "published", confirm: true, consentRequirement: "reconsent" }),
      }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, error: "consent_requirement_mismatch", existing: "notice" });
  });

  it("PATCH 라우트도 같은 변환을 쓴다 (구조 확인)", () => {
    expect(read("app/api/admin/app-legal-documents/[id]/route.ts")).toContain("legalConsentRequirementMismatchDbResponse(error)");
    expect(read("app/api/admin/app-legal-documents/route.ts")).toContain("legalConsentRequirementMismatchDbResponse(error)");
  });
});

describe("재감사 — RPC 실패 대체 경로도 새 규칙(언어 무관 버전)", () => {
  it("RPC 가 실패하면 게시 문서 전체(ko·en)를 읽어 TS 사본으로 판정한다", async () => {
    h.rpcData = null;
    h.docs = [
      { kind: "terms", locale: "ko", version: "v1", status: "published", effective_at: "2026-10-01T00:00:00Z", published_at: "2026-10-01T00:00:00Z", consent_requirement: "reconsent" },
      { kind: "terms", locale: "en", version: "v2", status: "published", effective_at: "2026-11-01T00:00:00Z", published_at: "2026-11-01T00:00:00Z", consent_requirement: "notice" },
      { kind: "privacy", locale: "ko", version: "p1", status: "published", effective_at: "2026-10-01T00:00:00Z", published_at: "2026-10-01T00:00:00Z", consent_requirement: "reconsent" },
    ];
    const v = await resolveRequiredConsentVersionsStrict();
    expect(v).toEqual({
      termsVersion: "v2",
      privacyVersion: "p1",
      source: "cms",
      acceptedTermsVersions: ["v2", "v1"],
      acceptedPrivacyVersions: ["p1"],
    });
  });

  it("RPC 도 문서 읽기도 실패하면(한 번도 못 읽음) strict 는 막는다", async () => {
    h.rpcData = null;
    h.docsError = { message: "boom" };
    await expect(resolveRequiredConsentVersionsStrict()).rejects.toThrow("required_consent_versions_unavailable");
  });
});
