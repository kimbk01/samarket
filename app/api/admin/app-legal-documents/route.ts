/**
 * GET/POST /api/admin/app-legal-documents — Admin Legal CMS (Slice 8 Phase 1)
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import {
  isLegalConsentRequirement,
  isLegalVersionConflictError,
  isMissingConsentRequirementColumnError,
  legalDocAuditSnapshot,
  legalPublishNeedsConsentRequirement,
} from "@/lib/legal/app-legal-document-edit-policy";
import {
  legalConsentRequirementMismatchDbResponse,
  legalConsentRequirementMismatchResponse,
  withLegalConsentRequirement,
} from "@/lib/legal/legal-document-consent-requirement.server";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  APP_LEGAL_DOCUMENT_SELECT,
  isAppLegalKind,
  isAppLegalLocale,
  isMissingAppLegalDocumentsTableError,
  normalizeAppLegalDocumentRow,
  type AppLegalStatus,
} from "@/lib/legal/app-legal-documents";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const { data, error } = await sb
    .from("app_legal_documents")
    .select(APP_LEGAL_DOCUMENT_SELECT)
    .order("updated_at", { ascending: false })
    .limit(200);

  if (error) {
    if (isMissingAppLegalDocumentsTableError(error.message ?? "")) {
      return NextResponse.json({ ok: true, documents: [], table_missing: true });
    }
    return internalErrorResponse("load_failed", "[/api/admin/app-legal-documents GET]", error);
  }

  const documents = await withLegalConsentRequirement(
    sb,
    (data ?? [])
      .map((row) => normalizeAppLegalDocumentRow(row as Record<string, unknown>))
      .filter((row): row is NonNullable<typeof row> => Boolean(row)),
  );

  return NextResponse.json({ ok: true, documents });
}

export async function POST(req: NextRequest) {
  // Legal text is member-facing contract: operations-settings permission (super admin passes).
  const admin = await requireAdminPermission("settings");
  if (!admin.ok) return admin.response;

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    kind?: string;
    locale?: string;
    title?: string;
    body?: string;
    version?: string;
    status?: string;
    effective_at?: string | null;
    confirm?: boolean;
    consentRequirement?: string;
  };

  if (!isAppLegalKind(body.kind) || !isAppLegalLocale(body.locale)) {
    return NextResponse.json({ ok: false, error: "invalid_kind_or_locale" }, { status: 400 });
  }
  const title = String(body.title ?? "").trim().slice(0, 200);
  const text = String(body.body ?? "").trim().slice(0, 100000);
  const version = String(body.version ?? "").trim().slice(0, 64);
  if (!title || !text || !version) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }

  const status: AppLegalStatus = body.status === "published" ? "published" : "draft";
  if (status === "published" && body.confirm !== true) {
    return NextResponse.json(
      { ok: false, error: "confirm_required", message: await adminServerText("admin_api_legal_confirm_required") },
      { status: 400 },
    );
  }
  const needsRequirement = status === "published" && legalPublishNeedsConsentRequirement(body.kind);
  if (needsRequirement && !isLegalConsentRequirement(body.consentRequirement)) {
    return NextResponse.json(
      { ok: false, error: "consent_requirement_required", message: await adminServerText("admin_api_legal_consent_required") },
      { status: 400 },
    );
  }
  if (needsRequirement && isLegalConsentRequirement(body.consentRequirement)) {
    // R3 — 같은 번호 = 같은 판: 다른 언어 문서와 개정 유형이 다르면 게시하지 않는다.
    const mismatch = await legalConsentRequirementMismatchResponse(sb, {
      kind: body.kind,
      version,
      locale: body.locale,
      requested: body.consentRequirement,
    });
    if (mismatch) return mismatch;
  }
  const now = new Date().toISOString();
  const effectiveAt = body.effective_at?.trim() || (status === "published" ? now : null);

  const { data, error } = await sb
    .from("app_legal_documents")
    .insert({
      kind: body.kind,
      locale: body.locale,
      title,
      body: text,
      version,
      status,
      effective_at: effectiveAt,
      published_at: status === "published" ? now : null,
      created_at: now,
      updated_at: now,
      ...(needsRequirement ? { consent_requirement: body.consentRequirement } : {}),
    })
    .select(APP_LEGAL_DOCUMENT_SELECT)
    .single();

  if (error) {
    if (isMissingAppLegalDocumentsTableError(error.message ?? "")) {
      return NextResponse.json(
        { ok: false, error: "table_missing", hint: "Apply migration 20261019120000_app_legal_documents" },
        { status: 503 },
      );
    }
    if (isLegalVersionConflictError(error)) {
      return NextResponse.json(
        { ok: false, error: "version_conflict", message: await adminServerText("admin_api_legal_version_conflict") },
        { status: 409 },
      );
    }
    // R3 재감사 — 확인과 저장 사이 다른 언어가 먼저 게시된 경쟁: DB 트리거 예외 → 409
    const mismatch = await legalConsentRequirementMismatchDbResponse(error);
    if (mismatch) return mismatch;
    if (isMissingConsentRequirementColumnError(error)) {
      return NextResponse.json(
        { ok: false, error: "consent_requirement_unavailable", message: await adminServerText("admin_api_legal_consent_unavailable") },
        { status: 503 },
      );
    }
    return internalErrorResponse("save_failed", "[/api/admin/app-legal-documents POST]", error);
  }

  const { clearRequiredConsentVersionsCacheAfterCommit } = await import(
    "@/lib/legal/resolve-required-consent-versions"
  );
  await clearRequiredConsentVersionsCacheAfterCommit();

  const normalized = normalizeAppLegalDocumentRow(data as Record<string, unknown>);
  const [created] = normalized ? await withLegalConsentRequirement(sb, [normalized]) : [normalized];
  if (created) {
    await appendAuditLog(sb, {
      actor_type: "admin",
      actor_id: admin.actor.userId,
      target_type: "app_legal_document",
      target_id: created.id,
      action: status === "published" ? "legal_document.create_published" : "legal_document.create_draft",
      before_json: null,
      after_json: legalDocAuditSnapshot(created),
    });
  }

  return NextResponse.json({ ok: true, document: created });
}
