/**
 * POST /api/admin/community/engine/comments/:commentId/hard-delete
 * body: { reason: string } — 댓글 행 영구 삭제 (설계 §4-3 C4 · §5-4 시트 「영구 삭제(위험 L3)」).
 *
 * 게시글 영구 삭제(`engine/posts/bulk-delete`)와 같은 규칙:
 * - 최고 관리자 전용, 사유 필수 (L3 대상명 재입력은 화면).
 * - 조건: 삭제 상태로 30일 경과(`COMMUNITY_HARD_DELETE_MIN_DAYS`) · 처리 안 된 신고(open·reviewing) 없음.
 *   삭제 시각 = `deleted_at`(트리거 `community_comments_track_deleted_at` — 작성자·관리자 삭제 모두, 마이그레이션 20271202200000).
 *   그 칸이 아직 없을 때(마이그레이션 적용 전)만 `moderated_at` → `updated_at` 으로 대신한다.
 *   관리자 숨김·삭제는 그 댓글의 열린 신고를 함께 닫으므로(C5) 신고 때문에 영구 삭제가 막히는 순환은 없다.
 * - 댓글 고유 조건: 답글이 달린 댓글은 막는다 — `community_comments.parent_id` FK 가 ON DELETE SET NULL 이라
 *   부모를 지우면 답글이 일반 댓글로 바뀐다(운영 DB 제약 2026-12-02 조회).
 * - 삭제 전에 행 전체를 감사 기록에 남기고, 기록에 실패하면 지우지 않는다.
 * - 댓글 수(`community_posts.comment_count`)는 DB 트리거 `sync_community_post_comment_count` 가 맞춘다(삭제 상태 댓글은 이미 빠져 있음).
 *   포인트는 같은 회수 함수(admin_remove, 같은 대상 1회만)를 한 번 더 불러 빠짐이 없게 한다.
 * → 성공 { ok, deleted: true } · 막힘 400 { ok:false, error: not_deleted|too_recent|open_reports|has_replies|audit_failed } ·
 *   없음 404 · 그 사이 상태가 바뀜 409 conflict · 삭제 실패 500 delete_failed
 */
import { NextRequest, NextResponse } from "next/server";
import { requireCommunitySuperAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import {
  COMMUNITY_HARD_DELETE_MIN_DAYS,
  normalizeCommunityAdminReason,
} from "@/lib/admin/community-admin/community-admin-reason";
import { applyCommunityPointReclaimOnModeration } from "@/lib/points/community-point-bridge";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ commentId: string }> }) {
  const gate = await requireCommunitySuperAdmin();
  if (!gate.ok) return gate.response;
  const { sb } = gate;

  const { commentId } = await ctx.params;
  const id = commentId?.trim();
  if (!id) return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });

  let json: { reason?: unknown };
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const reason = normalizeCommunityAdminReason(json.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });

  const [rowRes, reportsRes, repliesRes] = await Promise.all([
    sb.from("community_comments").select("*").eq("id", id).maybeSingle(),
    sb
      .from("community_reports")
      .select("id")
      .eq("target_type", "comment")
      .eq("target_id", id)
      .in("status", ["open", "reviewing"])
      .limit(1),
    sb.from("community_comments").select("id").eq("parent_id", id).limit(1),
  ]);
  if (rowRes.error || reportsRes.error || repliesRes.error) {
    return NextResponse.json({ ok: false, error: "preflight_failed" }, { status: 500 });
  }
  const row = rowRes.data as Record<string, unknown> | null;
  if (!row) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  const blocked = (error: string) => NextResponse.json({ ok: false, error }, { status: 400 });
  if (row.status !== "deleted") return blocked("not_deleted");
  const deletedAtMs = new Date(String(row.deleted_at ?? row.moderated_at ?? row.updated_at ?? 0)).getTime();
  if (!Number.isFinite(deletedAtMs) || Date.now() - deletedAtMs < COMMUNITY_HARD_DELETE_MIN_DAYS * 86_400_000) {
    return blocked("too_recent");
  }
  if ((Array.isArray(reportsRes.data) ? reportsRes.data : []).length > 0) return blocked("open_reports");
  if ((Array.isArray(repliesRes.data) ? repliesRes.data : []).length > 0) return blocked("has_replies");

  const audit = await appendCommunityAdminAudit(sb, req, {
    actorId: gate.userId,
    targetType: "community_comment",
    targetId: id,
    action: "community_comment.hard_delete",
    reason,
    before: row,
    after: null,
  });
  if (!audit.ok) return blocked("audit_failed");

  const { data: removed, error } = await sb
    .from("community_comments")
    .delete()
    .eq("id", id)
    .eq("status", "deleted")
    .select("id");
  if (error) return NextResponse.json({ ok: false, error: "delete_failed" }, { status: 500 });
  if ((Array.isArray(removed) ? removed : []).length === 0) {
    return NextResponse.json({ ok: false, error: "conflict" }, { status: 409 });
  }

  await applyCommunityPointReclaimOnModeration({ targetId: id, targetType: "comment", triggerType: "admin_remove" });
  const postId = String(row.post_id ?? "");
  if (postId) invalidateCommunityPostDetailSharedCache([postId]);
  return NextResponse.json({ ok: true, deleted: true, minDeletedDays: COMMUNITY_HARD_DELETE_MIN_DAYS });
}
