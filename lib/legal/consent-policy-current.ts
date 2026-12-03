/**
 * 어드민 감사 5단계 PR6 (2026-12-03) — 동의 정책 화면이 보여 줄 「실제 선택값」.
 *
 * 재동의 여부는 고정 규칙이 아니라 새 버전을 게시할 때 관리자가 고른 개정 유형(`consent_requirement`)이 정한다
 * (docs/legal-consent-revision-policy.md §3: reconsent = 다시 동의 · notice = 공지만, 이전 동의 유효).
 * 판정 SSOT 와 같은 문서를 고른다: 게시(ko) · 시행 시각 지난 것 중 최신 (`pickCurrentPublishedLegalDoc`, DB `required_consent_versions('ko')` 와 같은 규칙).
 */
import { pickCurrentPublishedLegalDoc, type AppLegalDocumentRow } from "@/lib/legal/app-legal-documents";

export type CurrentConsentRequirement = {
  version: string;
  /** null = 개정 유형 열이 아직 없는 DB(마이그레이션 20271106120000 전) */
  consentRequirement: "reconsent" | "notice" | null;
};

export function resolveCurrentConsentRequirements(
  docs: readonly AppLegalDocumentRow[],
  nowMs: number = Date.now()
): { terms: CurrentConsentRequirement | null; privacy: CurrentConsentRequirement | null } {
  const pick = (kind: "terms" | "privacy"): CurrentConsentRequirement | null => {
    const doc = pickCurrentPublishedLegalDoc(
      docs.filter((d) => d.kind === kind && d.locale === "ko"),
      nowMs
    );
    if (!doc) return null;
    const cr = doc.consent_requirement;
    return { version: doc.version, consentRequirement: cr === "reconsent" || cr === "notice" ? cr : null };
  };
  return { terms: pick("terms"), privacy: pick("privacy") };
}
