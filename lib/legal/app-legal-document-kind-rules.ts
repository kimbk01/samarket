/**
 * Admin Legal CMS — kind rules shared by the admin form (client) and the write policy (server).
 * Pure functions only: the client form must not import `app-legal-document-edit-policy.ts`
 * (it hashes bodies with node:crypto — 재감사 v2 §4-10, crypto-browserify polyfill in the admin bundle).
 */

export type LegalConsentRequirement = "reconsent" | "notice";

export function isLegalConsentRequirement(v: unknown): v is LegalConsentRequirement {
  return v === "reconsent" || v === "notice";
}

/** terms/privacy text is a consent record once published — never edited in place. */
export function isRequiredConsentLegalKind(kind: string | null | undefined): boolean {
  return kind === "terms" || kind === "privacy";
}

/**
 * Published text is a signed record — terms/privacy (member consent) and store_partner_terms (store owner pledge).
 * Same kinds as the DB trigger `app_legal_documents_published_immutable`.
 */
export function isPublishedTextFixedLegalKind(kind: string | null | undefined): boolean {
  return isRequiredConsentLegalKind(kind) || kind === "store_partner_terms";
}

/**
 * The consent gate judges terms/privacy by version number regardless of language (R3 · 결정 14) —
 * every terms/privacy publish, ko or en, chooses a revision type. Without it an en publish would
 * fall to the DB default 'reconsent' and ask every member again.
 */
export function legalPublishNeedsConsentRequirement(kind: string | null | undefined): boolean {
  return isRequiredConsentLegalKind(kind);
}
