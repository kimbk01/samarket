import { adminAuditNote } from "@/lib/admin/audit/admin-audit-note";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  insertAdminBanner,
  insertBannerChangeLog,
  listAdminBanners,
} from "@/lib/admin-banners/admin-banners-db";
import type { AdminBanner } from "@/lib/types/admin-banner";
import { validateMyPageBannerLinkForSave } from "@/lib/my/my-page-banner-destination";
import { labelFromDisplayAndUsername } from "@/lib/users/user-label";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: true, banners: [] });
  try {
    const banners = await listAdminBanners(sb);
    return NextResponse.json({ ok: true, banners });
  } catch (e) {
    return adminErrorResponse("load_failed", 500, e);
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  // G-18: 홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const body = (await req.json().catch(() => ({}))) as Partial<AdminBanner>;
  // DS-7 · C-1 (Owner 「설계안대로」 2026-11-04): 마이 배너 링크 = 앱 안 경로·이벤트만, **필수**(외부 https · 빈칸 거부).
  // 만들기는 항상 검사한다.
  {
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
    const { data: prof } = await sb
      .from("profiles")
      .select("display_name, nickname, username")
      .eq("id", admin.userId)
      .maybeSingle();
    const nick = labelFromDisplayAndUsername(
      String(prof?.display_name ?? prof?.nickname ?? ""),
      String(prof?.username ?? "")
    );

    const banner = await insertAdminBanner(sb, { ...body, createdBy: admin.userId });
    await insertBannerChangeLog(sb, {
      bannerId: banner.id,
      actionType: "create",
      adminId: admin.userId,
      adminNickname: nick || "admin",
      note: await adminAuditNote("admin_audit_note_banner_created"),
    });
    // 광고 최종 점검: 게시 사실을 변경 기록에 남긴다 — 삭제 판정(게시 이력 있으면 보관)이 이 기록을 본다
    if (banner.status === "active") {
      await insertBannerChangeLog(sb, {
        bannerId: banner.id,
        actionType: "activate",
        adminId: admin.userId,
        adminNickname: nick || "admin",
        note: await adminAuditNote("admin_audit_note_banner_published"),
      });
    }
    await appendAdminRouteAudit(sb, req, {
      actorId: admin.userId,
      targetType: "admin_banner",
      targetId: banner.id,
      action: "banner.create",
      after: banner as unknown as Record<string, unknown>,
    });
    return NextResponse.json({ ok: true, banner });
  } catch (e) {
    return adminErrorResponse("save_failed", 500, e);
  }
}
