import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { NextRequest, NextResponse } from "next/server";
import { permissionKeyAllowed } from "@/lib/admin/admin-user-server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  adminPatchPostAdInDb,
  fetchAdLogsForPostAdFromDb,
  fetchPostAdByIdForAdminFromDb,
  updatePostAdAdminNoteInDb,
} from "@/lib/ads/post-ads-supabase";
import { mapAdLogRow, mapPostAdRowToApplication } from "@/lib/ads/post-ad-application-adapter";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface PatchBody {
  action?: "confirm_payment" | "approve" | "reject" | "expire" | "save_memo";
  adminNote?: string;
  adminMemo?: string;
}

/**
 * GET /api/admin/ad-applications/[id]
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  const { id } = await params;
  const svc = tryCreateSupabaseServiceClient();
  if (!svc) {
    return NextResponse.json({ ok: false, error: "db_unavailable" }, { status: 503 });
  }

  const detail = await fetchPostAdByIdForAdminFromDb(svc, id);
  if (!detail.ok) {
    if ("notFound" in detail) {
      return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    }
    return internalErrorResponse("db_failed", "[/api/admin/ad-applications/[id] GET]", detail);
  }

  const application = mapPostAdRowToApplication({
    ...detail.row,
    durationDays: detail.durationDays,
  });

  const logsRes = await fetchAdLogsForPostAdFromDb(svc, id);
  const logs =
    logsRes.ok
      ? logsRes.logs.map((row) => mapAdLogRow(row))
      : [];

  return NextResponse.json({ ok: true, application, logs });
}

/**
 * PATCH /api/admin/ad-applications/[id]
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  // IA-04 (K-2): 광고·홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };

  const { id } = await params;
  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  /** 어드민 감사 2단계 PM1 (2026-12-03) — 입금 확인(돈이 들어온 것으로 처리) = 재무 권한도 필요 (예전 point 키 인정). DB 접근 전에 판정 */
  if (body.action === "confirm_payment" && !gate.actor.isSuperAdmin && !permissionKeyAllowed(gate.actor.permissions, "finance")) {
    return NextResponse.json({ ok: false, error: "forbidden_permission", permission: "finance" }, { status: 403 });
  }

  const svc = tryCreateSupabaseServiceClient();
  if (!svc) {
    return NextResponse.json({ ok: false, error: "db_unavailable" }, { status: 503 });
  }

  if (body.action === "save_memo") {
    const memo = body.adminMemo ?? body.adminNote ?? "";
    const res = await updatePostAdAdminNoteInDb(svc, id, memo);
    if (!res.ok) {
      return adminErrorResponse(res.notFound ? "not_found" : res.error ?? "update_failed", res.notFound ? 404 : 400);
    }
    await appendAdminRouteAudit(svc, req, {
      actorId: admin.userId,
      targetType: "post_ad",
      targetId: id,
      action: "post_ad.save_memo",
      after: { adminMemo: memo },
    });
    return NextResponse.json({ ok: true });
  }

  const action = body.action;
  if (!action || !["confirm_payment", "approve", "reject", "expire"].includes(action)) {
    return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400 });
  }

  const db = await adminPatchPostAdInDb(svc, id, admin.userId, action, body.adminNote);

  if (!db.ok) {
    return NextResponse.json(
      { ok: false, error: db.notFound ? "not_found" : db.error ?? "action_failed" },
      { status: db.notFound ? 404 : db.httpStatus ?? 400 }
    );
  }

  await appendAdminRouteAudit(svc, req, {
    actorId: admin.userId,
    targetType: "post_ad",
    targetId: id,
    action: `post_ad.${action}`,
    after: { action, adminNote: body.adminNote ?? null },
  });
  return NextResponse.json({ ok: true });
}
