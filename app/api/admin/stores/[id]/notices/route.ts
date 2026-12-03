import { NextRequest, NextResponse } from "next/server";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { afterStoreBannerOrNoticeWrite } from "@/lib/stores/store-banners.server";
import {
  deleteStoreNoticeWithImages,
  listStoreNotices,
  setStoreNoticeActive,
} from "@/lib/stores/store-notices.server";
import { storeNoticesUnavailableBody } from "@/lib/stores/store-notices-availability";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 어드민 감사 5단계 G1 — 관리자: 이 매장의 고객용 공지(`store_notices`) 보기·숨기기·삭제.
 * 조회 = 관리자 전원 · 쓰기 = business 키 + 사유 + 감사(`store.notice_*`, 대상 매장).
 * 본문은 사장님 route 와 같은 `lib/stores/store-notices.server.ts` (테이블 부재 = 503, 빈 목록 위장 금지).
 * (사장님에게 보내는 운영 공지 `/api/admin/stores/owner-notices` 와 다른 표다.)
 */
type Ctx = { params: Promise<{ id: string }> };

async function storeIdOf(context: Ctx): Promise<string> {
  const { id } = await context.params;
  return typeof id === "string" ? id.trim() : "";
}

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = (await req.json()) as unknown;
    return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function GET(_req: NextRequest, context: Ctx) {
  if (!(await isRouteAdmin())) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const sid = await storeIdOf(context);
  if (!sid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const list = await listStoreNotices(sb, sid);
  if (!list.ok) {
    if (list.unavailable) return NextResponse.json(storeNoticesUnavailableBody(), { status: 503 });
    return internalErrorResponse("load_failed", "[/api/admin/stores/[id]/notices GET]", list.error, 500);
  }
  return NextResponse.json({ ok: true, notices: list.notices });
}

export async function PATCH(req: NextRequest, context: Ctx) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const sid = await storeIdOf(context);
  if (!sid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  const body = await readBody(req);
  if (!body) return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const noticeId = typeof body.notice_id === "string" ? body.notice_id.trim() : "";
  if (!noticeId) return NextResponse.json({ ok: false, error: "missing_notice_id" }, { status: 400 });
  if (typeof body.is_active !== "boolean") {
    return NextResponse.json({ ok: false, error: "invalid_is_active" }, { status: 400 });
  }
  const reason = parseAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const isActive = body.is_active;
  const done = await setStoreNoticeActive(sb, { storeId: sid, noticeId, isActive });
  if (!done.ok) {
    if (done.unavailable) return NextResponse.json(storeNoticesUnavailableBody(), { status: 503 });
    if (done.status === 500) {
      return internalErrorResponse(done.error, "[/api/admin/stores/[id]/notices PATCH]", done.cause, 500);
    }
    return NextResponse.json({ ok: false, error: done.error }, { status: done.status });
  }

  await appendAdminRouteAudit(sb, req, {
    actorId: gate.actor.userId,
    targetType: "store",
    targetId: sid,
    action: isActive ? "store.notice_show" : "store.notice_hide",
    before: done.before,
    after: { notice_id: noticeId, is_active: isActive, reason },
  });
  await afterStoreBannerOrNoticeWrite(sb, sid, isActive ? "admin_store.notice_show" : "admin_store.notice_hide");
  return NextResponse.json({ ok: true, is_active: isActive });
}

export async function DELETE(req: NextRequest, context: Ctx) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const sid = await storeIdOf(context);
  if (!sid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  const body = await readBody(req);
  if (!body) return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const noticeId = typeof body.notice_id === "string" ? body.notice_id.trim() : "";
  if (!noticeId) return NextResponse.json({ ok: false, error: "missing_notice_id" }, { status: 400 });
  const reason = parseAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const done = await deleteStoreNoticeWithImages(sb, { storeId: sid, noticeId, context: "admin/notice/hard-delete" });
  if (!done.ok) {
    if (done.unavailable) return NextResponse.json(storeNoticesUnavailableBody(), { status: 503 });
    if (done.status === 500) {
      return internalErrorResponse(done.error, "[/api/admin/stores/[id]/notices DELETE]", done.cause, 500);
    }
    return NextResponse.json({ ok: false, error: done.error }, { status: done.status });
  }

  await appendAdminRouteAudit(sb, req, {
    actorId: gate.actor.userId,
    targetType: "store",
    targetId: sid,
    action: "store.notice_delete",
    before: done.before,
    after: { notice_id: noticeId, reason },
  });
  await afterStoreBannerOrNoticeWrite(sb, sid, "admin_store.notice_delete", done.slug);
  return NextResponse.json({ ok: true });
}
