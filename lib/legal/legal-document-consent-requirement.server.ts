import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppLegalDocumentRow } from "@/lib/legal/app-legal-documents";
import { NextResponse } from "next/server";
import {
  findLegalConsentRequirementMismatch,
  isLegalConsentRequirement,
  type LegalConsentRequirement,
  type LegalConsentSibling,
} from "@/lib/legal/app-legal-document-edit-policy";
import { adminServerText } from "@/lib/i18n/admin-server-language";

/**
 * Adds `consent_requirement` (terms/privacy revision type) to Admin rows.
 * Read separately from APP_LEGAL_DOCUMENT_SELECT so member/legal readers keep working before
 * migration 20271106120000; a failed read leaves the rows unchanged.
 */
export async function withLegalConsentRequirement(
  sb: SupabaseClient,
  rows: AppLegalDocumentRow[],
): Promise<AppLegalDocumentRow[]> {
  const ids = rows.map((r) => r.id).filter(Boolean);
  if (!ids.length) return rows;
  try {
    const { data, error } = await sb
      .from("app_legal_documents")
      .select("id, consent_requirement")
      .in("id", ids);
    if (error || !Array.isArray(data)) return rows;
    const byId = new Map<string, "reconsent" | "notice">();
    for (const r of data as Array<{ id?: unknown; consent_requirement?: unknown }>) {
      if (r.consent_requirement === "reconsent" || r.consent_requirement === "notice") {
        byId.set(String(r.id), r.consent_requirement);
      }
    }
    return rows.map((r) => (byId.has(r.id) ? { ...r, consent_requirement: byId.get(r.id) } : r));
  } catch {
    return rows;
  }
}

/**
 * R3 — other-language documents with the same kind and version (same edition), for the publish
 * mismatch check. `ok:false` = read failed (callers refuse the publish rather than split an edition).
 */
export async function readLegalConsentSiblings(
  sb: SupabaseClient,
  input: { kind: string; version: string; locale: string },
): Promise<{ ok: true; rows: LegalConsentSibling[] } | { ok: false }> {
  try {
    const { data, error } = await sb
      .from("app_legal_documents")
      .select("locale, consent_requirement, published_at")
      .eq("kind", input.kind)
      .eq("version", input.version)
      .neq("locale", input.locale);
    if (error || !Array.isArray(data)) return { ok: false };
    return { ok: true, rows: data as LegalConsentSibling[] };
  } catch {
    return { ok: false };
  }
}

/**
 * Publish guard (POST·PATCH): same kind+version in another language already published with a different
 * revision type → 409 `consent_requirement_mismatch`; sibling read failed → 503. null = publish may go on.
 */
export async function legalConsentRequirementMismatchResponse(
  sb: SupabaseClient,
  input: { kind: string; version: string; locale: string; requested: LegalConsentRequirement },
): Promise<NextResponse | null> {
  const read = await readLegalConsentSiblings(sb, input);
  if (!read.ok) {
    return NextResponse.json(
      { ok: false, error: "consent_requirement_check_failed", message: await adminServerText("admin_api_legal_consent_check_failed") },
      { status: 503 },
    );
  }
  const existing = findLegalConsentRequirementMismatch(read.rows, input.requested);
  if (!existing) return null;
  return consentRequirementMismatch409(existing);
}

async function consentRequirementMismatch409(existing: LegalConsentRequirement | null): Promise<NextResponse> {
  const label = existing
    ? await adminServerText(existing === "notice" ? "admin_app_notice_only" : "admin_app_re_consent_required")
    : "";
  return NextResponse.json(
    {
      ok: false,
      error: "consent_requirement_mismatch",
      existing,
      message: await adminServerText("admin_api_legal_consent_mismatch", { requirement: label }),
    },
    { status: 409 },
  );
}

/**
 * DB 트리거 `app_legal_documents_consent_requirement_guard` (마이그레이션 20271204130000) 예외 —
 * 앱 확인과 저장 사이에 다른 관리자가 다른 언어를 먼저 게시한 경쟁. DETAIL = 그 문서의 개정 유형.
 * 맞으면 409 `consent_requirement_mismatch`(앱 확인과 같은 모양), 아니면 null.
 */
export async function legalConsentRequirementMismatchDbResponse(
  error: { code?: string; message?: string; details?: string | null } | null | undefined,
): Promise<NextResponse | null> {
  if (!error || !/consent_requirement_mismatch/.test(String(error.message ?? ""))) return null;
  const detail = String(error.details ?? "").trim();
  return consentRequirementMismatch409(isLegalConsentRequirement(detail) ? detail : null);
}
