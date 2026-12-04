/**
 * 어드민 감사 5단계 PR6 (2026-12-03) — 동의 정책 화면이 보여 줄 「실제 선택값」.
 *
 * 재동의 여부는 고정 규칙이 아니라 새 버전을 게시할 때 관리자가 고른 개정 유형(`consent_requirement`)이 정한다
 * (docs/legal-consent-revision-policy.md §3: reconsent = 다시 동의 · notice = 공지만, 이전 동의 유효).
 *
 * 마무리 R3 (PR7 · 결정 14): 판정은 언어와 무관하게 버전 번호 기준 — 같은 번호의 ko·en 은 같은 판.
 * DB `required_consent_versions` 와 같은 규칙(`resolveConsentVersionBasis`)으로 지금 판·다시 동의 기준 판을 고른다.
 */
import type { AppLegalDocumentRow } from "@/lib/legal/app-legal-documents";
import { resolveConsentVersionBasis } from "@/lib/legal/consent-version-basis";

export type CurrentConsentRequirement = {
  version: string;
  /** null = 개정 유형 열이 아직 없는 DB(마이그레이션 20271106120000 전) */
  consentRequirement: "reconsent" | "notice" | null;
  /** 가장 최근 「재동의」 판 번호 — 이 번호 이후 동의한 회원은 다시 묻지 않는다. null = 없음 */
  reconsentVersion: string | null;
};

export function resolveCurrentConsentRequirements(
  docs: readonly AppLegalDocumentRow[],
  nowMs: number = Date.now()
): { terms: CurrentConsentRequirement | null; privacy: CurrentConsentRequirement | null } {
  const basis = resolveConsentVersionBasis(docs, nowMs);
  const pick = (kind: "terms" | "privacy"): CurrentConsentRequirement | null => {
    const b = basis[kind];
    if (!b) return null;
    return { version: b.currentVersion, consentRequirement: b.currentRequirement, reconsentVersion: b.reconsentVersion };
  };
  return { terms: pick("terms"), privacy: pick("privacy") };
}
