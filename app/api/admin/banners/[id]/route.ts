import { adminAuditNote } from "@/lib/admin/audit/admin-audit-note";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  getAdminBannerById,
  insertBannerChangeLog,
  listBannerChangeLogs,
  removeAdminBanner,
  updateAdminBanner,
} from "@/lib/admin-banners/admin-banners-db";
import type { AdminBanner } from "@/lib/types/admin-banner";
import { validateMyPageBannerLinkForSave } from "@/lib/my/my-page-banner-destination";
import { labelFromDisplayAndUsername } from "@/lib/users/user-label";
import { ADMIN_REASON_MIN_LENGTH } from "@/lib/admin/operator-ux/admin-reason";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const { id } = await ctx.params;
  try {
    const [banner, logs] = await Promise.all([
      getAdminBannerById(sb, id),
      listBannerChangeLogs(sb, id, 50),
    ]);
    if (!banner) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    return NextResponse.json({ ok: true, banner, logs });
  } catch (e) {
    return adminErrorResponse("load_failed", 500, e);
  }
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  // G-18: 홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as Partial<AdminBanner>;
  // DS-7 · C-1 (Owner 「설계안대로」 2026-11-04): 마이 배너 링크 = 앱 안 경로·이벤트만, **필수**(외부 https · 빈칸 거부).
  // 수정은 링크를 보낼 때만 검사한다(운영에 이미 저장된 외부 링크 행은 다른 칸만 고치면 그대로 둔다).
  if (body.targetUrl !== undefined) {
    const link = validateMyPageBannerLinkForSave(body.targetUrl);
    if (!link.ok) {
      return NextResponse.json(
        { ok: false, error: `invalid_target_url:${link.error}` },
        { status: 400 }
      );
    }
    body.targetUrl = link.href;
  }

  try {
    const beforeBanner = await getAdminBannerById(sb, id).catch(() => null);
    const banner = await updateAdminBanner(sb, id, body);
    const { data: prof } = await sb
      .from("profiles")
      .select("display_name, nickname, username")
      .eq("id", admin.userId)
      .maybeSingle();
    const nick = labelFromDisplayAndUsername(
      String(prof?.display_name ?? prof?.nickname ?? ""),
      String(prof?.username ?? "")
    );
    await insertBannerChangeLog(sb, {
      bannerId: id,
      actionType: "update",
      adminId: admin.userId,
      adminNickname: nick || "admin",
      note: await adminAuditNote("admin_audit_note_banner_updated"),
    });
    // 광고 최종 점검: 게시로 바뀐 사실을 변경 기록에 남긴다 — 삭제 판정(게시 이력 있으면 보관)이 이 기록을 본다
    if (banner.status === "active" && beforeBanner?.status !== "active") {
      await insertBannerChangeLog(sb, {
        bannerId: id,
        actionType: "activate",
        adminId: admin.userId,
        adminNickname: nick || "admin",
        note: await adminAuditNote("admin_audit_note_banner_published"),
      });
    }
    await appendAdminRouteAudit(sb, req, {
      actorId: admin.userId,
      targetType: "admin_banner",
      targetId: id,
      action: "banner.update",
      before: (beforeBanner as unknown as Record<string, unknown> | null) ?? null,
      after: banner as unknown as Record<string, unknown>,
    });
    return NextResponse.json({ ok: true, banner });
  } catch (e) {
    return adminErrorResponse("save_failed", 500, e);
  }
}

/**
 * 배너 삭제 (감사 AD-01 · Owner J-4): 노출 전 초안은 실제 삭제, 그 외는 숨김 보관 — `removeAdminBanner`.
 */
export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  // G-18: 홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const { id } = await ctx.params;
  // 삭제 = L3 (사유 + 대상 재입력) — 화면과 같은 사유 규칙을 서버도 검증한다.
  const body = (await req.json().catch(() => ({}))) as { reason?: unknown };
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < ADMIN_REASON_MIN_LENGTH) {
    return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  }
  try {
    const result = await removeAdminBanner(sb, id);
    if (!result) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    if (result.kind === "archived") {
      await insertBannerChangeLog(sb, {
        bannerId: id,
        actionType: "hide",
        adminId: admin.userId,
        adminNickname: "admin",
        note: await adminAuditNote("admin_audit_note_banner_archived", { reason }),
      });
    }
    await appendAdminRouteAudit(sb, req, {
      actorId: admin.userId,
      targetType: "admin_banner",
      targetId: id,
      action: result.kind === "deleted" ? "banner.delete" : "banner.archive",
      before: result.before as unknown as Record<string, unknown>,
      after: {
        reason,
        ...(result.kind === "archived" ? (result.banner as unknown as Record<string, unknown>) : {}),
      },
    });
    return NextResponse.json({ ok: true, result: result.kind });
  } catch (e) {
    return adminErrorResponse("delete_failed", 500, e);
  }
}
