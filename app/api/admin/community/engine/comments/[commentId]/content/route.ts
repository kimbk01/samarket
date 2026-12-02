import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { NextRequest, NextResponse } from "next/server";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { notifyCommunityContentModerated } from "@/lib/notifications/notify-community-moderation";
import { applyCommunityPointReclaimOnCommentEdit } from "@/lib/points/community-point-bridge";
import { getCommunityFeedOps } from "@/lib/community-feed/community-ops-settings";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { isMissingDbObjectError } from "@/app/api/admin/community/engine/comments/comment-revisions-schema.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EDIT_RPC = "admin_community_comment_edit";

/**
 * PATCH /api/admin/community/engine/comments/:commentId/content — 관리자 댓글 본문 수정 (설계 §4-3 C4 · §5-4 시트 「댓글 수정(L2)」).
 * body: { content: string, expectedUpdatedAt: string(화면이 읽은 updated_at 원문), reason: string(필수) }
 * - 본문 UPDATE + 수정 이력(`community_comment_revisions`) INSERT 는 DB 함수 `admin_community_comment_edit` 한 트랜잭션.
 *   updated_at 이 화면 값과 다르면 아무것도 바꾸지 않고 409 conflict.
 * - 이력 표·함수가 아직 없으면(마이그레이션 적용 전) 503 `comment_revisions_not_ready` — 수정도 하지 않는다 (이력 없는 수정 금지).
 * - 성공 뒤: 감사 기록 · 작성자 알림(comment edited) · 포인트 자격 재확인(작성자 수정과 같은 `applyCommunityPointReclaimOnCommentEdit`) · 글 상세 캐시 비움.
 * → { ok, comment: { id, post_id, content, updated_at }, revisionId, unchanged?, auditOk }
 */
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ commentId: string }> }) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;

  const { commentId } = await ctx.params;
  const id = commentId?.trim();
  if (!id) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });

  let body: { content?: unknown; expectedUpdatedAt?: unknown; reason?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const content = typeof body.content === "string" ? body.content.trim() : "";
  if (!content) return NextResponse.json({ ok: false, error: "content_required" }, { status: 400 });
  const expectedUpdatedAt = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
  if (!expectedUpdatedAt || !Number.isFinite(Date.parse(expectedUpdatedAt))) {
    return NextResponse.json({ ok: false, error: "expected_updated_at_required" }, { status: 400 });
  }
  const reason = normalizeCommunityAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  const ops = await getCommunityFeedOps();
  if (content.length > ops.max_comment_length) {
    return NextResponse.json(
      { ok: false, error: "comment_too_long", max: ops.max_comment_length },
      { status: 400 }
    );
  }

  const { data, error } = await sb.rpc(EDIT_RPC, {
    p_comment_id: id,
    p_expected_updated_at: expectedUpdatedAt,
    p_content: content,
    p_editor_id: admin.userId,
    p_reason: reason,
  });
  if (error) {
    if (isMissingDbObjectError(error)) {
      return NextResponse.json({ ok: false, error: "comment_revisions_not_ready" }, { status: 503 });
    }
    return NextResponse.json({ ok: false, error: "edit_failed" }, { status: 500 });
  }
  const row = (data ?? {}) as {
    ok?: boolean;
    error?: string;
    unchanged?: boolean;
    post_id?: string | null;
    user_id?: string | null;
    prev_content?: string | null;
    content?: string | null;
    updated_at?: string | null;
    revision_id?: number | string | null;
  };
  if (row.ok !== true) {
    const code = String(row.error ?? "edit_failed");
    const status =
      code === "conflict" ? 409 : code === "not_found" ? 404 : code === "edit_failed" ? 500 : 400;
    return NextResponse.json({ ok: false, error: code }, { status });
  }
  const postId = String(row.post_id ?? "");
  const comment = { id, post_id: row.post_id ?? null, content: row.unchanged ? content : row.content ?? content, updated_at: row.updated_at ?? null };
  if (row.unchanged) {
    return NextResponse.json({ ok: true, unchanged: true, comment, revisionId: null, auditOk: true });
  }

  const audit = await appendCommunityAdminAudit(sb, req, {
    actorId: admin.userId,
    targetType: "community_comment",
    targetId: id,
    action: "community_comment.content_edit",
    reason,
    before: { post_id: row.post_id ?? null, user_id: row.user_id ?? null, content: row.prev_content ?? null },
    after: { content: comment.content, revision_id: row.revision_id ?? null },
  });

  if (postId) {
    try {
      await notifyCommunityContentModerated(sb, {
        userId: row.user_id,
        postId,
        commentId: id,
        kind: "edited",
        reason,
        dedupeId: `${id}:edit:${String(row.revision_id ?? row.updated_at ?? "")}`,
      });
    } catch (e) {
      console.error("[admin comment content] notify", e);
    }
  }
  try {
    await applyCommunityPointReclaimOnCommentEdit({ commentId: id, content: comment.content });
  } catch (e) {
    console.error("[admin comment content] point eligibility", e);
  }
  if (postId) invalidateCommunityPostDetailSharedCache([postId]);

  return NextResponse.json({
    ok: true,
    comment,
    revisionId: row.revision_id != null ? String(row.revision_id) : null,
    auditOk: audit.ok,
  });
}
