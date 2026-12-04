import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import {
  formatAdminMemberLabel,
  loadAdminMemberIdentityMap,
} from "@/lib/admin-community/member-identity";
import { isMissingDbObjectError } from "@/app/api/admin/community/engine/comments/comment-revisions-schema.server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/community/engine/comments/:commentId/revisions?limit=50
 * 관리자 댓글 수정 이력 (설계 §4-3 C4 · 시트 「수정 이력」) — 최신순.
 * → { ok, ready, revisions: [{ id, comment_id, prev_content, new_content, editor_id, editor_label, reason, created_at }] }
 * `ready=false` = 이력 표가 아직 없음(마이그레이션 적용 전) — 화면은 「수정 이력 저장 칸이 아직 없음」을 보인다.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ commentId: string }> }) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;

  const { commentId } = await ctx.params;
  const id = commentId?.trim();
  if (!id) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });

  const limitRaw = Number(req.nextUrl.searchParams.get("limit") ?? 50);
  const limit = Math.min(200, Math.max(1, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 50));

  const { data, error } = await sb
    .from("community_comment_revisions")
    .select("id, comment_id, prev_content, new_content, editor_id, reason, created_at")
    .eq("comment_id", id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (error) {
    if (isMissingDbObjectError(error)) return NextResponse.json({ ok: true, ready: false, revisions: [] });
    return internalErrorResponse("load_failed", "[/api/admin/community/engine/comments/[commentId]/revisions GET]", error);
  }

  const rows = (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
  const identityMap = await loadAdminMemberIdentityMap(
    sb,
    rows.map((r) => String(r.editor_id ?? "")).filter(Boolean)
  );
  const revisions = rows.map((r) => {
    const editorId = r.editor_id != null ? String(r.editor_id) : null;
    const identity = editorId ? identityMap.get(editorId) : undefined;
    return {
      id: String(r.id ?? ""),
      comment_id: String(r.comment_id ?? ""),
      prev_content: r.prev_content != null ? String(r.prev_content) : null,
      new_content: r.new_content != null ? String(r.new_content) : null,
      editor_id: editorId,
      editor_label: editorId ? formatAdminMemberLabel(identity ?? null) : null,
      reason: r.reason != null ? String(r.reason) : null,
      created_at: r.created_at != null ? String(r.created_at) : null,
    };
  });

  return NextResponse.json({ ok: true, ready: true, revisions });
}
