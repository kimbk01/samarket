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
import {
  APP_NOTICE_MEMBER_AUDIENCE,
  isAppNoticeAudience,
  isOwnerAnnouncementAudience,
  parseAppNoticeAudience,
} from "@/lib/notices/app-notice-audience";
import {
  escapeAdminIlike,
  isAdminListUuid,
  sanitizeAdminListSearch,
} from "@/lib/admin/pagination/parse-admin-list-page";
import {
  appNoticeAdminSortColumn,
  applyAppNoticeStatusFilter,
  parseAppNoticeAdminStatus,
} from "@/lib/notices/admin-app-notice-status";
import {
  parsePlatformAdminListPage,
  platformAdminListRange,
} from "@/lib/admin/platform-list/admin-platform-list-page";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 감사 로그 — 본문 전체 대신 길이만 남긴다. */
function noticeAuditSnapshot(row: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!row) return null;
  const { body, ...rest } = row;
  return { ...rest, body_length: typeof body === "string" ? body.length : null };
}

/**
 * GET /api/admin/app-notices — list Customer Center contents (회원 공지 전용)
 * - `limit`(20/50/100)·`offset` 이 있으면 서버 페이지 + `total`(count exact) — 고객센터 콘텐츠 목록 화면.
 *   필터: `content_type` · `q`(제목 검색, UUID 면 id 일치) · `status`(live·scheduled·ended·hidden) · `sort`(created·updated·views).
 * - 없으면 기존 응답(최근 200건) — 알림 캠페인 화면·캠페인 작성 화면의 콘텐츠 선택 호출자 호환.
 * - 두 경우 모두 전체 회원 대상(all) 글만 준다. 사장님 전용 공지(audience ≠ all)는 어드민 「매장 공지」
 *   (`GET /api/admin/stores/owner-notices`) 에서만 본다 (설계 v3.2 §3-4 · Owner 2026-11-10).
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const params = req.nextUrl.searchParams;
  const typeRaw = params.get("content_type");
  const page = parsePlatformAdminListPage(params);
  const sortColumn = appNoticeAdminSortColumn(params.get("sort"));
  let q = page
    ? sb
        .from("app_notices")
        .select(APP_NOTICES_CONTENT_SELECT, { count: "exact" })
        .is("deleted_at", null)
        .order(sortColumn, { ascending: false })
        .order("id", { ascending: false })
        .range(...platformAdminListRange(page))
    : sb
        .from("app_notices")
        .select(APP_NOTICES_CONTENT_SELECT)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(200);
  if (isCustomerCenterContentType(typeRaw)) {
    q = q.eq("content_type", typeRaw);
  }
  q = q.eq("audience", APP_NOTICE_MEMBER_AUDIENCE);
  if (page) {
    q = applyAppNoticeStatusFilter(q, parseAppNoticeAdminStatus(params.get("status")), new Date().toISOString());
    const term = sanitizeAdminListSearch(params.get("q"));
    if (term) {
      q = isAdminListUuid(term) ? q.eq("id", term) : q.ilike("title", `%${escapeAdminIlike(term)}%`);
    }
  }

  const { data, error, count } = await q;

  if (error) {
    if (isMissingAppNoticesTableError(error.message ?? "")) {
      return NextResponse.json({
        ok: true,
        notices: [],
        table_missing: true,
        ...(page ? { total: 0, limit: page.limit, offset: page.offset } : {}),
      });
    }
    return internalErrorResponse("load_failed", "[/api/admin/app-notices GET]", error);
  }

  if (page) {
    const notices = data ?? [];
    return NextResponse.json({
      ok: true,
      notices,
      total: count ?? notices.length,
      limit: page.limit,
      offset: page.offset,
    });
  }
  return NextResponse.json({ ok: true, notices: data ?? [] });
}

/** POST /api/admin/app-notices — create board content */
export async function POST(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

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
    audience?: string;
    is_pinned?: boolean;
  };
  const title = String(body.title ?? "").trim().slice(0, 200);
  const text = String(body.body ?? "").trim().slice(0, 20000);
  if (!title || !text) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }

  const contentType = parseCustomerCenterContentType(body.content_type, "notice");
  const hero = normalizeCustomerCenterHeroImageUrl(body.hero_image_url);
  const authorOverride = typeof body.author_label === "string" ? body.author_label.trim() : "";
  if (body.audience !== undefined && !isAppNoticeAudience(body.audience)) {
    return NextResponse.json({ ok: false, error: "invalid_audience" }, { status: 400 });
  }
  const audience = parseAppNoticeAudience(body.audience, "all");
  // 사장님 전용 공지(어드민 「매장 공지」) 작성 = `/admin/stores` 쓰기와 같은 business 키 (접근표 action)
  if (isOwnerAnnouncementAudience(audience)) {
    const writer = await requireAdminPermission("business");
    if (!writer.ok) return writer.response;
  } else {
    // 플랫폼 감사 v3 §3-10: 회원 공지 쓰기 = settings 키 (접근표 `/admin/app/notices` action)
    const writer = await requireAdminPermission("settings");
    if (!writer.ok) return writer.response;
  }
  const now = new Date().toISOString();
  const { data, error } = await sb
    .from("app_notices")
    .insert({
      title,
      body: text,
      content_type: contentType,
      hero_image_url: hero,
      // S7 — 업데이트 소식만 앱 버전(32자), 그 외 종류는 NULL
      app_version:
        contentType === "update" && typeof body.app_version === "string" && body.app_version.trim()
          ? body.app_version.trim().slice(0, 32)
          : null,
      author_label: authorOverride || null,
      // 배달 오픈 4단계 — 보는 사람 · 고정(사장님 운영 공지에만 의미)
      audience,
      is_pinned: isOwnerAnnouncementAudience(audience) && body.is_pinned === true,
      comment_enabled: body.comment_enabled !== false,
      is_active: body.is_active !== false,
      starts_at: body.starts_at?.trim() || null,
      ends_at: body.ends_at?.trim() || null,
      published_at: now,
      created_by: admin.userId,
      created_at: now,
      updated_at: now,
    })
    .select(APP_NOTICES_CONTENT_SELECT)
    .single();

  if (error) {
    if (isMissingAppNoticesTableError(error.message ?? "")) {
      return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
    }
    return internalErrorResponse("save_failed", "[/api/admin/app-notices POST]", error);
  }

  const id = String(data.id);
  await appendAdminRouteAudit(sb, req, {
    actorId: admin.userId,
    targetType: "app_notice",
    targetId: id,
    action: "app_notice.create",
    after: noticeAuditSnapshot(data as unknown as Record<string, unknown>),
  });
  // 어드민 감사 5단계 PR5 — 새 공지도 홈 「최신 공지」 한 줄에 바로 보이게 (홈 분류 캐시 즉시 만료)
  revalidateTag(HOME_LAYOUT_SERVER_CACHE_TAG, { expire: 0 });
  return NextResponse.json({
    ok: true,
    notice: data,
    memberHref: buildAppNoticeDetailPath(id),
    canonicalHref: buildCustomerCenterBoardDetailPath(contentType, id),
  });
}
