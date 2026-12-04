/**
 * Required legal consent versions — CMS published with STORE_* fallback.
 * CONTRACT: app_legal_documents TEXT is public SSOT; consent gate versions follow published `version`
 * strings. Published terms/privacy text is immutable — a revision is a new version.
 *
 * R3 (어드민 감사 마무리 · 결정 14): DB `required_consent_versions` (20271204130000) judges by version
 * number regardless of language — same number ko·en = one edition (rules: lib/legal/consent-version-basis.ts).
 * Before that migration the function reads ko only. Both result shapes carry the same keys
 * (`terms`·`privacy`·`*_accepted`; the new one adds `basis:'version'`·`*_reconsent`), so this reader
 * accepts either (`parseRequiredConsentVersionsRpc`). Member records hold the version string only,
 * so switching language never asks again.
 * DO NOT invent versions; DO NOT treat dibay-privacy-policy-content as consent SSOT.
 *
 * A new version published as 「notice」 keeps earlier consents back to the latest 「reconsent」
 * version valid (`acceptedTermsVersions` / `acceptedPrivacyVersions`); a 「reconsent」 version
 * accepts only itself.
 *
 * When the RPC fails, the fallback reads the published terms/privacy rows of every language and judges
 * them with the same rule (TS copy `resolveConsentVersionBasis`) — not ko only (재감사 2026-12-04).
 *
 * STORE_* fallback applies only when no published row of that kind exists. A failed CMS read is NOT
 * "no row": it keeps the last successfully read value, and strict callers fail closed.
 */
import { revalidateTag, unstable_cache } from "next/cache";
import type { AppLegalDocumentRow } from "@/lib/legal/app-legal-documents";
import { resolveConsentVersionBasis } from "@/lib/legal/consent-version-basis";
import { loadPublishedAppLegalDocumentResult } from "@/lib/legal/load-published-legal-document";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { STORE_PRIVACY_VERSION, STORE_TERMS_VERSION } from "@/lib/auth/store-member-policy";

export type RequiredConsentVersions = {
  termsVersion: string;
  privacyVersion: string;
  source: "cms" | "fallback";
  /** Still-valid consent versions (current first). Absent = only the current version. */
  acceptedTermsVersions?: readonly string[];
  acceptedPrivacyVersions?: readonly string[];
};

function acceptedList(raw: unknown, current: string): readonly string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const list = raw.map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean);
  if (!list.includes(current)) return undefined;
  return list;
}

const CACHE_TTL_MS = 30_000;
/** 서버 한 대 기억 — `expiresAt` = min(읽은 시각 + 30초, 다음 시행 시각) */
let cache: { expiresAt: number; value: RequiredConsentVersions } | null = null;

/**
 * 서버 공유 기억 (2026-12-05 · 설계 request-overhead-shared-cache-design-2026-12-04 §4-2 · Auth Amendment 2026-12-05).
 * 운영 근거: `rpc/required_consent_versions` 하루 2,294번 — 값은 모든 회원이 같은데 서버 한 대에 30초만 기억해
 * Vercel 이 서버를 새로 띄울 때마다 다시 읽었다.
 * - DB 함수 결과의 `next_change_at`(아직 시행 전인 게시 문서의 가장 이른 시행 시각, 마이그레이션 20271205120000)이
 *   지나면 공유 값을 쓰지 않고 다시 읽는다 → 시행 시각 반영이 지금(30초)보다 늦어지지 않는다.
 * - 결과에 `next_change_at` 키가 없으면(예전 DB 함수) 공유 기억을 쓰지 않는다 — 지금 동작 그대로.
 * - 약관 저장(관리자 라우트 2곳)은 `clearRequiredConsentVersionsCacheAfterCommit()` 로 태그를 지운다.
 *   저장 직전에 시작된 다시 읽기가 지운 뒤에 옛 값을 써 넣는 경우를 막으려고, 저장 뒤 1.5초 기다렸다가 지운다.
 * - 시행 시각이 지난 값의 태그 지우기는 라우트 핸들러에서만 실제로 된다(렌더·proxy 에서는 무시됨).
 *   그래도 시행 시각이 지난 값은 쓰지 않으므로 반영은 늦지 않다 — 다시 읽는 비용만 남는다.
 * - 공유 기억 키에 Supabase 주소를 넣는다(다른 프로젝트 값과 섞이지 않게).
 * - 공유 기억 실패(요청 밖·캐시 없음·DB 오류) → 아래 지금 경로(DB 함수 → 문서 읽기 → lastGood → strict 실패 시 닫힘).
 */
export const REQUIRED_CONSENT_VERSIONS_SHARED_TAG = "legal-required-consent-versions";
export const REQUIRED_CONSENT_VERSIONS_SHARED_REVALIDATE_SEC = 600;

type SharedConsentVersions = { value: RequiredConsentVersions; nextChangeAtMs: number | null };

class SharedConsentVersionsUnavailable extends Error {}

/** `next_change_at` 키 — 없음/모양 틀림 = undefined(공유 기억 안 씀), null = 시행 대기 문서 없음 */
export function parseRequiredConsentNextChangeAt(data: unknown): number | null | undefined {
  if (!data || typeof data !== "object" || !("next_change_at" in data)) return undefined;
  const raw = (data as { next_change_at?: unknown }).next_change_at;
  if (raw === null) return null;
  if (typeof raw !== "string") return undefined;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : undefined;
}

let sharedLoader: (() => Promise<SharedConsentVersions>) | null = null;

function getSharedLoader(): () => Promise<SharedConsentVersions> {
  if (!sharedLoader) {
    const supabaseUrl = String(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
    sharedLoader = unstable_cache(
      async (): Promise<SharedConsentVersions> => {
        const sb = tryCreateSupabaseServiceClient();
        if (!sb || typeof (sb as { rpc?: unknown }).rpc !== "function") {
          throw new SharedConsentVersionsUnavailable("no_service_client");
        }
        const rpcClient = sb as unknown as {
          rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
        };
        const { data, error } = await rpcClient.rpc("required_consent_versions", { p_locale: "ko" });
        if (error) throw new SharedConsentVersionsUnavailable("rpc_failed");
        const value = parseRequiredConsentVersionsRpc(data);
        const nextChangeAtMs = parseRequiredConsentNextChangeAt(data);
        // 판정 불가·예전 함수(키 없음)는 기억하지 않는다 (throw → 저장 안 됨)
        if (!value || nextChangeAtMs === undefined) throw new SharedConsentVersionsUnavailable("not_cacheable");
        return { value, nextChangeAtMs };
      },
      ["legal-required-consent-versions:v2", supabaseUrl],
      { revalidate: REQUIRED_CONSENT_VERSIONS_SHARED_REVALIDATE_SEC, tags: [REQUIRED_CONSENT_VERSIONS_SHARED_TAG] }
    );
  }
  return sharedLoader;
}

function invalidateRequiredConsentVersionsShared(): void {
  try {
    revalidateTag(REQUIRED_CONSENT_VERSIONS_SHARED_TAG, { expire: 0 });
  } catch {
    /* 요청 밖·렌더 중 — 자연 만료(600초) 또는 다음 시행 시각 검사가 막는다 */
  }
}

/** 지금 쓸 수 있는 공유 값 — 실패·시행 시각 지남·모양 틀림이면 null (→ 지금 경로) */
async function readSharedRequiredConsentVersions(nowMs: number): Promise<SharedConsentVersions | null> {
  try {
    const shared = await getSharedLoader()();
    if (!shared || !shared.value || typeof shared.value.termsVersion !== "string") return null;
    if (typeof shared.value.privacyVersion !== "string") return null;
    if (shared.nextChangeAtMs !== null && typeof shared.nextChangeAtMs !== "number") return null;
    if (shared.nextChangeAtMs !== null && shared.nextChangeAtMs <= nowMs) {
      // 시행 시각이 지났다 — 옛 값을 쓰지 않고 다시 읽는다. 공유 값도 지워 다음 요청이 새 값을 기억하게 한다.
      invalidateRequiredConsentVersionsShared();
      return null;
    }
    return shared;
  } catch {
    return null;
  }
}
/** Last successfully read value — survives TTL; used only when a fresh read fails. */
let lastGood: RequiredConsentVersions | null = null;

export class RequiredConsentVersionsUnavailableError extends Error {
  constructor() {
    super("required_consent_versions_unavailable");
    this.name = "RequiredConsentVersionsUnavailableError";
  }
}

/** 약관 저장 성공 뒤 — 서버 한 대 기억과 서버 공유 기억을 함께 지운다 */
export function clearRequiredConsentVersionsCache(): void {
  cache = null;
  invalidateRequiredConsentVersionsShared();
}

/** 저장 직전에 시작된 다시 읽기(옛 값)가 끝날 시간 */
export const REQUIRED_CONSENT_CLEAR_SETTLE_MS = 1_500;

/**
 * 관리자 약관 저장 라우트 전용 — 저장 성공 직후 서버 한 대 기억을 지우고, 1.5초 뒤 공유 기억 태그를 지운다.
 * (저장 전에 DB 를 읽기 시작한 다른 서버가 지운 뒤에 옛 값을 써 넣으면 600초 동안 옛 값이 남는 경쟁을 막는다.)
 */
export async function clearRequiredConsentVersionsCacheAfterCommit(
  settleMs: number = REQUIRED_CONSENT_CLEAR_SETTLE_MS
): Promise<void> {
  cache = null;
  if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs));
  clearRequiredConsentVersionsCache();
}

/** Test helper — also forgets the last good read. */
export function resetRequiredConsentVersionsStateForTests(): void {
  cache = null;
  lastGood = null;
  sharedLoader = null;
}

export function getFallbackRequiredConsentVersions(): RequiredConsentVersions {
  return {
    termsVersion: STORE_TERMS_VERSION,
    privacyVersion: STORE_PRIVACY_VERSION,
    source: "fallback",
  };
}

function versionsFromCms(cmsTermsRaw: unknown, cmsPrivacyRaw: unknown): RequiredConsentVersions {
  const cmsTerms = String(cmsTermsRaw ?? "").trim();
  const cmsPrivacy = String(cmsPrivacyRaw ?? "").trim();
  return {
    termsVersion: cmsTerms || STORE_TERMS_VERSION,
    privacyVersion: cmsPrivacy || STORE_PRIVACY_VERSION,
    source: cmsTerms && cmsPrivacy ? "cms" : "fallback",
  };
}

/**
 * `required_consent_versions` 결과 → 판정 값. 예전 함수(ko 만 · `basis` 없음, 또는 `*_accepted` 없음)와
 * 새 함수(`basis:'version'` · 언어 무관 판) 결과를 같은 방식으로 받는다. 모양이 틀리면 null(→ 기존 문서 읽기 경로).
 */
export function parseRequiredConsentVersionsRpc(data: unknown): RequiredConsentVersions | null {
  if (!data || typeof data !== "object") return null;
  const row = data as { terms?: unknown; privacy?: unknown; terms_accepted?: unknown; privacy_accepted?: unknown };
  const base = versionsFromCms(row.terms, row.privacy);
  if (base.source !== "cms") return base;
  const acceptedTermsVersions = acceptedList(row.terms_accepted, base.termsVersion);
  const acceptedPrivacyVersions = acceptedList(row.privacy_accepted, base.privacyVersion);
  return {
    ...base,
    ...(acceptedTermsVersions ? { acceptedTermsVersions } : {}),
    ...(acceptedPrivacyVersions ? { acceptedPrivacyVersions } : {}),
  };
}

/**
 * 순서 2 (docs/audit/supabase-request-fanout-full-root-cause-2026-11-01.md): 버전 번호만 1회.
 * `required_consent_versions` 는 아래 기존 경로(종류별 최신 20행 → 적용 시각 지난 것 → `pickCurrentPublishedLegalDoc`)와
 * 같은 규칙으로 고른 문서의 version 만 돌려준다 — 본문(약관·개인정보 약 11KB)을 읽지 않는다.
 * null = 호출 실패 → 기존 경로.
 */
async function readRequiredConsentVersionsViaRpc(): Promise<RequiredConsentVersions | null> {
  const sb = tryCreateSupabaseServiceClient();
  if (!sb || typeof (sb as { rpc?: unknown }).rpc !== "function") return null;
  try {
    // p_locale 은 함수 서명 호환용 — 새 함수는 판정에 쓰지 않는다(예전 함수는 ko 만 본다).
    const { data, error } = await (sb as any).rpc("required_consent_versions", { p_locale: "ko" });
    if (error) return null;
    return parseRequiredConsentVersionsRpc(data);
  } catch {
    return null;
  }
}

type DocsRead = { ok: true; value: RequiredConsentVersions } | { ok: false; missingRequirementColumn: boolean };

/**
 * RPC 실패 대체 경로 (재감사) — 이용약관·개인정보 게시 문서를 언어 구분 없이 읽어 DB 함수와 같은 규칙
 * (TS 사본 `resolveConsentVersionBasis`)으로 판정한다. 버전·시각·개정 유형만 읽는다(본문 없음).
 */
async function readRequiredConsentVersionsViaDocs(): Promise<DocsRead> {
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return { ok: false, missingRequirementColumn: false };
  try {
    const { data, error } = await sb
      .from("app_legal_documents")
      .select("kind, locale, version, status, effective_at, published_at, consent_requirement")
      .eq("status", "published")
      .in("kind", ["terms", "privacy"]);
    if (error || !Array.isArray(data)) {
      const msg = String((error as { message?: string } | null)?.message ?? "");
      return { ok: false, missingRequirementColumn: /consent_requirement/i.test(msg) };
    }
    const basis = resolveConsentVersionBasis(data as unknown as AppLegalDocumentRow[], Date.now());
    const base = versionsFromCms(basis.terms?.currentVersion, basis.privacy?.currentVersion);
    if (base.source !== "cms") return { ok: true, value: base };
    const acceptedTermsVersions = acceptedList(basis.terms?.acceptedVersions, base.termsVersion);
    const acceptedPrivacyVersions = acceptedList(basis.privacy?.acceptedVersions, base.privacyVersion);
    return {
      ok: true,
      value: {
        ...base,
        ...(acceptedTermsVersions ? { acceptedTermsVersions } : {}),
        ...(acceptedPrivacyVersions ? { acceptedPrivacyVersions } : {}),
      },
    };
  } catch {
    return { ok: false, missingRequirementColumn: false };
  }
}

async function readRequiredConsentVersions(): Promise<RequiredConsentVersions | null> {
  const viaRpc = await readRequiredConsentVersionsViaRpc();
  if (viaRpc) return viaRpc;
  const viaDocs = await readRequiredConsentVersionsViaDocs();
  if (viaDocs.ok) return viaDocs.value;
  // 개정 유형 열이 아직 없는 예전 DB(20271106120000 전)만 — 예전처럼 한국어 지금 판 번호 하나
  if (!viaDocs.missingRequirementColumn) return null;
  const [terms, privacy] = await Promise.all([
    loadPublishedAppLegalDocumentResult("terms", "ko"),
    loadPublishedAppLegalDocumentResult("privacy", "ko"),
  ]);
  if (!terms.ok || !privacy.ok) return null;
  return versionsFromCms(terms.row?.version, privacy.row?.version);
}

/**
 * Strict — throws `RequiredConsentVersionsUnavailableError` when the CMS cannot be read and no
 * value was ever read in this process. Use where a wrong answer would grant access.
 */
export async function resolveRequiredConsentVersionsStrict(): Promise<RequiredConsentVersions> {
  const now = Date.now();
  if (cache && now < cache.expiresAt) return cache.value;

  let value: RequiredConsentVersions | null = null;
  let expiresAt = now + CACHE_TTL_MS;
  const shared = await readSharedRequiredConsentVersions(now);
  if (shared) {
    value = shared.value;
    if (shared.nextChangeAtMs !== null) expiresAt = Math.min(expiresAt, shared.nextChangeAtMs);
  } else {
    try {
      value = await readRequiredConsentVersions();
    } catch {
      value = null;
    }
  }
  if (value) {
    cache = { expiresAt, value };
    lastGood = value;
    return value;
  }
  if (lastGood) return lastGood;
  throw new RequiredConsentVersionsUnavailableError();
}

/**
 * Lenient — same as strict, but when nothing was ever read it returns the STORE_* fallback
 * (pre-existing behavior for display / redirect surfaces that must not 500).
 */
export async function resolveRequiredConsentVersions(): Promise<RequiredConsentVersions> {
  try {
    return await resolveRequiredConsentVersionsStrict();
  } catch {
    return getFallbackRequiredConsentVersions();
  }
}
