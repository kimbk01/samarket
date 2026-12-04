import { NextRequest, NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { HOME_LAYOUT_SERVER_CACHE_TAG } from "@/lib/home/home-layout-contract";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { buildAppNoticeDetailPath } from "@/lib/notices/app-notice-paths";
import {
  APP_NOTICES_CONTENT_SELECT,
  isCustomerCenterContentType,
  parseCustomerCenterContentType,
} from "@/lib/notices/customer-center-content";
import { buildCustomerCenterBoardDetailPath } from "@/lib/notices/customer-center-content-paths";
import { normalizeCustomerCenterHeroImageUrl } from "@/lib/notices/customer-center-media";
import { isMissingAppNoticesTableError } from "@/lib/notices/is-missing-app-notices-table-error";
import { isAppNoticeAudience, isOwnerAnnouncementAudience } from "@/lib/notices/app-notice-audience";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** 감사 로그 — 본문 전체 대신 길이만 남긴다. */
function noticeAuditSnapshot(row: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!row) return null;
  const { body, ...rest } = row;
  return { ...rest, body_length: typeof body === "string" ? body.length : null };
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  const { id: raw } = await ctx.params;
  const id = String(raw ?? "").trim();
  if (!id) return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const { data, error } = await sb
    .from("app_notices")
    .select(APP_NOTICES_CONTENT_SELECT)
    .eq("id", id)
    .maybeSingle();

  if (error) {
    if (isMissingAppNoticesTableError(error.message ?? "")) {
      return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    }
    return internalErrorResponse("load_failed", "[/api/admin/app-notices/[id] GET]", error);
  }
  if (!data) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  const contentType = parseCustomerCenterContentType(data.content_type, "notice");
  return NextResponse.json({
    ok: true,
    notice: data,
    memberHref: buildAppNoticeDetailPath(id),
    canonicalHref: buildCustomerCenterBoardDetailPath(contentType, id),
  });
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  const { id: raw } = await ctx.params;
  const id = String(raw ?? "").trim();
  if (!id) return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    title?: string;
    body?: string;
    content_type?: string;
    hero_image_url?: string | null;
    app_version?: string | null;
    author_label?: string | null;
    comment_enabled?: boolean;
    is_active?: boolean;
    starts_at?: string | null;
    ends_at?: string | null;
    archived?: boolean;
    soft_delete?: boolean;
    audience?: string;
    is_pinned?: boolean;
    /** 삭제·보관 사유 (공지관리 확인창 · 감사 기록에만 남김) */
    reason?: string;
  };
  const actionReason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.title === "string") patch.title = body.title.trim().slice(0, 200);
  if (typeof body.body === "string") patch.body = body.body.trim().slice(0, 20000);
  if (isCustomerCenterContentType(body.content_type)) patch.content_type = body.content_type;
  if (body.app_version !== undefined) {
    // S7 — 업데이트 소식 글의 앱 버전(32자). 빈 값 = NULL.
    const v = typeof body.app_version === "string" ? body.app_version.trim().slice(0, 32) : "";
    patch.app_version = v || null;
  }
  if (body.hero_image_url !== undefined) {
    patch.hero_image_url = normalizeCustomerCenterHeroImageUrl(body.hero_image_url);
  }
  if (body.author_label !== undefined) {
    patch.author_label =
      typeof body.author_label === "string" && body.author_label.trim()
        ? body.author_label.trim().slice(0, 80)
        : null;
  }
  if (body.audience !== undefined) {
    if (!isAppNoticeAudience(body.audience)) {
      return NextResponse.json({ ok: false, error: "invalid_audience" }, { status: 400 });
    }
    patch.audience = body.audience;
    // 고정은 사장님 운영 공지에만 — 전체 회원 글로 바꾸면 고정 해제
    if (!isOwnerAnnouncementAudience(body.audience)) patch.is_pinned = false;
  }
  if (typeof body.is_pinned === "boolean" && patch.is_pinned === undefined) patch.is_pinned = body.is_pinned;
  if (typeof body.comment_enabled === "boolean") patch.comment_enabled = body.comment_enabled;
  if (typeof body.is_active === "boolean") patch.is_active = body.is_active;
  if (body.starts_at !== undefined) patch.starts_at = body.starts_at?.trim() || null;
  if (body.ends_at !== undefined) patch.ends_at = body.ends_at?.trim() || null;
  if (body.archived === true) patch.archived_at = new Date().toISOString();
  if (body.archived === false) patch.archived_at = null;
  if (body.soft_delete === true) patch.deleted_at = new Date().toISOString();

  if (patch.title === "" || patch.body === "") {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }

  const { data: beforeRow } = await sb
    .from("app_notices")
    .select(APP_NOTICES_CONTENT_SELECT)
    .eq("id", id)
    .maybeSingle();

  // 사장님 전용 공지(어드민 「매장 공지」)를 고치거나 사장님 대상으로 바꾸는 저장 = business 키 (`/admin/stores` 접근표 action)
  const beforeAudience = (beforeRow as { audience?: string | null } | null)?.audience;
  if (isOwnerAnnouncementAudience(beforeAudience) || isOwnerAnnouncementAudience(body.audience)) {
    const writer = await requireAdminPermission("business");
    if (!writer.ok) return writer.response;
  } else {
    // 플랫폼 감사 v3 §3-10: 회원 공지 수정·숨기기·보관·삭제 = settings 키 (접근표 `/admin/app/notices` action)
    const writer = await requireAdminPermission("settings");
    if (!writer.ok) return writer.response;
  }

  const { data, error } = await sb
    .from("app_notices")
    .update(patch)
    .eq("id", id)
    .select(APP_NOTICES_CONTENT_SELECT)
    .maybeSingle();

  if (error) {
    return internalErrorResponse("save_failed", "[/api/admin/app-notices/[id] PATCH]", error);
  }
  if (!data) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  await appendAdminRouteAudit(sb, req, {
    actorId: admin.userId,
    targetType: "app_notice",
    targetId: id,
    action:
      body.soft_delete === true
        ? "app_notice.delete"
        : body.archived === true
          ? "app_notice.archive"
          : "app_notice.update",
    before: noticeAuditSnapshot(beforeRow as unknown as Record<string, unknown> | null),
    after: {
      ...noticeAuditSnapshot(data as unknown as Record<string, unknown>),
      ...(actionReason ? { reason: actionReason } : {}),
    },
  });
  // 어드민 감사 5단계 PR5 — 홈 「최신 공지」 한 줄(홈 분류 캐시 5분)을 즉시 만료 (숨김·삭제한 공지가 남지 않게)
  revalidateTag(HOME_LAYOUT_SERVER_CACHE_TAG, { expire: 0 });
  const contentType = parseCustomerCenterContentType(data.content_type, "notice");
  return NextResponse.json({
    ok: true,
    notice: data,
    memberHref: buildAppNoticeDetailPath(id),
    canonicalHref: buildCustomerCenterBoardDetailPath(contentType, id),
  });
}
