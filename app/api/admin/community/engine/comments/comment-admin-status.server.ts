import "server-only";

/**
 * 정보 공유 어드민 댓글 상태 변경 (숨기기·다시 공개/복구·삭제) — 단건 PATCH 와 일괄 POST 가 같은 함수를 쓴다
 * (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-3 C5·C6 · §5-4 「댓글」 일괄 「서버 1회」).
 *
 * 댓글마다: 현재 상태 = 화면이 본 상태(expectedStatus)일 때만 조건부 UPDATE(CAS) → 포인트 회수(숨김·삭제) → 감사 기록 → 작성자 알림.
 * 숨김·삭제로 바뀐 댓글은 열린 신고(open·reviewing)를 함께 「신고 인정」으로 닫는다 (C5 · `resolveOpenReportsForTargets`).
 * 삭제는 상태 변경만(복구 가능) — 영구 삭제는 `[commentId]/hard-delete` 하나.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { notifyCommunityContentModerated } from "@/lib/notifications/notify-community-moderation";
import { applyCommunityPointReclaimOnModeration } from "@/lib/points/community-point-bridge";
import { resolveCommunityCommentModerationKind } from "@/lib/community-feed/comment-display";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { resolveOpenReportsForTargets } from "@/lib/admin/community-admin/resolve-target-reports.server";

export type CommentAdminStatus = "active" | "hidden" | "deleted";

export const COMMENT_ADMIN_STATUS_SELECT =
  "id, post_id, user_id, status, is_hidden, is_deleted, moderated_by, moderated_at, moderation_reason, updated_at";

export function isCommentAdminStatus(v: unknown): v is CommentAdminStatus {
  return v === "active" || v === "hidden" || v === "deleted";
}

export type CommentStatusItem = { id: string; expectedStatus: string };

export type CommentStatusItemResult =
  | { id: string; ok: true; unchanged?: boolean; comment: Record<string, unknown> }
  | {
      id: string;
      ok: false;
      code: "not_found" | "conflict" | "author_deleted_not_restorable" | "update_failed";
      comment?: Record<string, unknown> | null;
    };

export type CommentStatusChangeResult = {
  results: CommentStatusItemResult[];
  /** 실제로 상태가 바뀐 댓글 id */
  changedIds: string[];
  /** 함께 닫은 열린 신고 수 (C5) */
  closedReportCount: number;
  /** 신고 종결·알림 중 일부 실패 (콘텐츠 조치는 그대로) */
  reportWarning: boolean;
  /** 감사 기록 실패가 있었음 */
  auditFailed: boolean;
};

type Row = {
  id?: string;
  post_id?: string | null;
  user_id?: string | null;
  status?: string | null;
  is_hidden?: boolean | null;
  is_deleted?: boolean | null;
  moderated_by?: string | null;
};

export async function changeCommentAdminStatus(
  sb: SupabaseClient,
  req: Request | null,
  input: { actorId: string; items: readonly CommentStatusItem[]; status: CommentAdminStatus; reason: string | null }
): Promise<CommentStatusChangeResult> {
  const items = input.items;
  const ids = [...new Set(items.map((i) => i.id))];
  const existing = new Map<string, Row>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data, error } = await sb.from("community_comments").select(COMMENT_ADMIN_STATUS_SELECT).in("id", chunk);
    if (error) throw new Error(error.message);
    for (const r of (Array.isArray(data) ? data : []) as Row[]) existing.set(String(r.id ?? ""), r);
  }

  const removing = input.status === "hidden" || input.status === "deleted";
  const results: CommentStatusItemResult[] = [];
  const changedIds: string[] = [];
  const changedPostIds = new Set<string>();
  let auditFailed = false;

  /**
   * 댓글마다 상태 변경·포인트 회수·감사·알림 — 예전엔 100개를 한 줄로 차례차례(최대 약 400회 왕복) 처리해 시간 초과 위험.
   * 서로 독립이라 8개씩 동시에 처리한다(결과 순서는 요청 순서 유지 · 최종 점검 2026-12-03).
   */
  const processOne = async (item: (typeof items)[number]): Promise<CommentStatusItemResult> => {
    const ex = existing.get(item.id);
    if (!ex) {
      return { id: item.id, ok: false, code: "not_found" };
    }
    if (String(ex.status ?? "") !== item.expectedStatus) {
      return { id: item.id, ok: false, code: "conflict", comment: ex as Record<string, unknown> };
    }
    /** 작성자가 스스로 지운 댓글은 관리자가 되살리지 않는다 (감사 L16) */
    if (input.status === "active" && resolveCommunityCommentModerationKind(ex as never) === "deleted_by_author") {
      return { id: item.id, ok: false, code: "author_deleted_not_restorable" };
    }
    if (ex.status === input.status) {
      return { id: item.id, ok: true, unchanged: true, comment: ex as Record<string, unknown> };
    }

    const nowIso = new Date().toISOString();
    const patch: Record<string, unknown> = {
      status: input.status,
      updated_at: nowIso,
      moderated_by: input.actorId,
      moderated_at: nowIso,
      moderation_reason: input.reason,
      is_hidden: input.status === "hidden",
      is_deleted: input.status === "deleted",
    };
    const { data: updated, error } = await sb
      .from("community_comments")
      .update(patch)
      .eq("id", item.id)
      .eq("status", item.expectedStatus)
      .select(COMMENT_ADMIN_STATUS_SELECT)
      .maybeSingle();
    if (error) {
      return { id: item.id, ok: false, code: "update_failed" };
    }
    if (!updated) {
      const { data: fresh } = await sb
        .from("community_comments")
        .select(COMMENT_ADMIN_STATUS_SELECT)
        .eq("id", item.id)
        .maybeSingle();
      return { id: item.id, ok: false, code: "conflict", comment: (fresh as Record<string, unknown> | null) ?? null };
    }

    changedIds.push(item.id);
    const postId = String(ex.post_id ?? "");
    if (postId) changedPostIds.add(postId);

    if (removing) {
      await applyCommunityPointReclaimOnModeration({ targetId: item.id, targetType: "comment", triggerType: "admin_remove" });
    }

    const audit = await appendCommunityAdminAudit(sb, req, {
      actorId: input.actorId,
      targetType: "community_comment",
      targetId: item.id,
      action: `community_comment.status_${input.status}`,
      reason: input.reason,
      before: {
        post_id: ex.post_id ?? null,
        user_id: ex.user_id ?? null,
        status: ex.status ?? null,
        is_hidden: ex.is_hidden ?? null,
        is_deleted: ex.is_deleted ?? null,
      },
      after: patch,
    });
    if (!audit.ok) auditFailed = true;

    if (postId) {
      try {
        await notifyCommunityContentModerated(sb, {
          userId: ex.user_id,
          postId,
          commentId: item.id,
          kind: input.status === "hidden" ? "hidden" : input.status === "deleted" ? "deleted" : "restored",
          reason: input.reason,
          dedupeId: `${item.id}:${nowIso}`,
        });
      } catch (e) {
        console.error("[admin comment status] notify", e);
      }
    }
    return { id: item.id, ok: true, comment: updated as Record<string, unknown> };
  };
  const CONCURRENCY = 8;
  for (let i = 0; i < items.length; i += CONCURRENCY) {
    results.push(...(await Promise.all(items.slice(i, i + CONCURRENCY).map(processOne))));
  }

  let closedReportCount = 0;
  let reportWarning = false;
  if (removing && changedIds.length > 0) {
    try {
      const closed = await resolveOpenReportsForTargets(sb, req, {
        targetType: "comment",
        targetIds: changedIds,
        action: input.status === "hidden" ? "hide" : "delete",
        actorId: input.actorId,
        reason: input.reason ?? "",
      });
      closedReportCount = closed.closedIds.length;
      reportWarning = closed.warning;
    } catch (e) {
      console.error("[admin comment status] resolve reports", e);
      reportWarning = true;
    }
  }

  if (changedPostIds.size > 0) invalidateCommunityPostDetailSharedCache([...changedPostIds]);
  return { results, changedIds, closedReportCount, reportWarning, auditFailed };
}
