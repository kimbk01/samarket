import { NextRequest, NextResponse } from "next/server";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import {
  afterStoreBannerOrNoticeWrite,
  deleteStoreBannerWithImage,
  listStoreBanners,
  setStoreBannerActive,
} from "@/lib/stores/store-banners.server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 어드민 감사 5단계 G1 — 관리자: 이 매장 배너(`store_banners`) 보기·숨기기·삭제.
 * 조회 = 관리자 전원(매장 상세 GET 과 같음) · 쓰기 = business 키 + 사유 + 감사(`store.banner_*`, 대상 매장).
 * 조회·삭제·노출 변경·캐시 무효화 본문은 사장님 route 와 같은 `lib/stores/store-banners.server.ts`.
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

  const list = await listStoreBanners(sb, sid);
  if (!list.ok) return internalErrorResponse("load_failed", "[/api/admin/stores/[id]/banners GET]", list.error, 500);
  return NextResponse.json({
    ok: true,
    banners: list.banners,
    ...(list.migrationPending ? { meta: { migration_pending: true } } : {}),
  });
}

export async function PATCH(req: NextRequest, context: Ctx) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const sid = await storeIdOf(context);
  if (!sid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  const body = await readBody(req);
  if (!body) return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const bannerId = typeof body.banner_id === "string" ? body.banner_id.trim() : "";
  if (!bannerId) return NextResponse.json({ ok: false, error: "missing_banner_id" }, { status: 400 });
  if (typeof body.is_active !== "boolean") {
    return NextResponse.json({ ok: false, error: "invalid_is_active" }, { status: 400 });
  }
  const reason = parseAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const isActive = body.is_active;
  const done = await setStoreBannerActive(sb, { storeId: sid, bannerId, isActive });
  if (!done.ok) {
    if (done.status === 500) {
      return internalErrorResponse(done.error, "[/api/admin/stores/[id]/banners PATCH]", done.cause, 500);
    }
    return NextResponse.json({ ok: false, error: done.error }, { status: done.status });
  }

  await appendAdminRouteAudit(sb, req, {
    actorId: gate.actor.userId,
    targetType: "store",
    targetId: sid,
    action: isActive ? "store.banner_show" : "store.banner_hide",
    before: done.before,
    after: { banner_id: bannerId, is_active: isActive, reason },
  });
  await afterStoreBannerOrNoticeWrite(sb, sid, isActive ? "admin_store.banner_show" : "admin_store.banner_hide");
  return NextResponse.json({ ok: true, is_active: isActive });
}

export async function DELETE(req: NextRequest, context: Ctx) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const sid = await storeIdOf(context);
  if (!sid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  const body = await readBody(req);
  if (!body) return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const bannerId = typeof body.banner_id === "string" ? body.banner_id.trim() : "";
  if (!bannerId) return NextResponse.json({ ok: false, error: "missing_banner_id" }, { status: 400 });
  const reason = parseAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const done = await deleteStoreBannerWithImage(sb, { storeId: sid, bannerId, context: "admin/banner/hard-delete" });
  if (!done.ok) {
    if (done.status === 500) {
      return internalErrorResponse(done.error, "[/api/admin/stores/[id]/banners DELETE]", done.cause, 500);
    }
    return NextResponse.json({ ok: false, error: done.error }, { status: done.status });
  }

  await appendAdminRouteAudit(sb, req, {
    actorId: gate.actor.userId,
    targetType: "store",
    targetId: sid,
    action: "store.banner_delete",
    before: done.before,
    after: { banner_id: bannerId, reason },
  });
  await afterStoreBannerOrNoticeWrite(sb, sid, "admin_store.banner_delete", done.slug);
  return NextResponse.json({ ok: true });
}
