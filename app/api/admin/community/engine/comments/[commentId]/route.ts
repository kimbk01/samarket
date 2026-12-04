import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { NextRequest, NextResponse } from "next/server";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import {
  changeCommentAdminStatus,
  isCommentAdminStatus,
} from "@/app/api/admin/community/engine/comments/comment-admin-status.server";
import { serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/community/engine/comments/:commentId
 * body: { status: 'active'|'hidden'|'deleted', expectedStatus: string, reason?: string }
 * - 숨김·삭제는 사유 필수 (복구는 선택). CAS: 현재 상태가 expectedStatus 와 다르면 409 { error:'conflict', comment }.
 * - 숨김·삭제 성공 시 그 댓글의 열린 신고를 함께 닫는다 (설계 §4-3 C5) → { closedReportCount, reportWarning }.
 * Soft status update only — 영구 삭제는 `./hard-delete` (최고 관리자 · L3). 부수효과는 일괄 POST 와 같은 함수(`comment-admin-status.server`).
 */
export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ commentId: string }> }
) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;

  const { commentId } = await ctx.params;
  const id = commentId?.trim();
  if (!id) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });

  let body: { status?: string; expectedStatus?: string; reason?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  if (!isCommentAdminStatus(body.status)) {
    return NextResponse.json({ ok: false, error: "no_updates" }, { status: 400 });
  }
  const status = body.status;
  const expectedStatus = typeof body.expectedStatus === "string" ? body.expectedStatus.trim() : "";
  if (!expectedStatus) {
    return NextResponse.json({ ok: false, error: "expected_status_required" }, { status: 400 });
  }
  const reason = normalizeCommunityAdminReason(body.reason);
  if ((status === "hidden" || status === "deleted") && !reason) {
    return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  }

  let out: Awaited<ReturnType<typeof changeCommentAdminStatus>>;
  try {
    out = await changeCommentAdminStatus(sb, req, {
      actorId: admin.userId,
      items: [{ id, expectedStatus }],
      status,
      reason,
    });
  } catch (e) {
    return serviceErrorResponse(e instanceof Error ? e.message : "server_error", 500, "server_error", "[/api/admin/community/engine/comments/[commentId] PATCH]");
  }
  const r = out.results[0];
  if (!r) return NextResponse.json({ ok: false, error: "server_error" }, { status: 500 });
  if (!r.ok) {
    if (r.code === "not_found") return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    if (r.code === "conflict") {
      return NextResponse.json({ ok: false, error: "conflict", comment: r.comment ?? null }, { status: 409 });
    }
    if (r.code === "author_deleted_not_restorable") {
      return NextResponse.json(
        { ok: false, error: "author_deleted_not_restorable", code: "author_deleted_not_restorable" },
        { status: 409 }
      );
    }
    return NextResponse.json({ ok: false, error: r.code }, { status: 500 });
  }
  return NextResponse.json({
    ok: true,
    comment: r.comment,
    ...(r.unchanged ? { unchanged: true } : {}),
    auditOk: !out.auditFailed,
    closedReportCount: out.closedReportCount,
    reportWarning: out.reportWarning,
  });
}
