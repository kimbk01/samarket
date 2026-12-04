import "server-only";

/**
 * 콘텐츠 조치 → 그 대상의 열린 신고 자동 종결 (정보 공유 단독 운영 설계 v2 §4-3 C5 · 시안 §4-4 「숨기기·삭제 시 그 글의 열린 신고 자동 종결」).
 *
 * 관리자가 신고함 밖(게시글·댓글 화면·일괄 처리)에서 글·댓글을 숨기거나 지우면, 그 대상의 처리 대기(`open`)·검토 중(`reviewing`) 신고를
 * 신고 처리 함수(`admin_community_report_decide`)가 닫을 때와 같은 칸으로 「신고 인정(resolved)」 처리한다.
 * - 조건부 UPDATE 한 번(상태가 open·reviewing 인 행만) — 동시에 신고함에서 처리된 행은 건드리지 않는다.
 * - 신고자에게는 신고함과 같은 「처리 완료」 알림만 보낸다 (조치 내용·피신고자 비공개 · O-11).
 * - 닫은 신고마다 신고함 처리(`community-reports/[id]/decision`)와 같은 감사 기록을 남긴다
 *   (targetType `community_report` · action `community_report.decision` · after.via = `content_moderation` + 조치 대상).
 * - 실패해도 콘텐츠 조치는 되돌리지 않는다 — 호출처가 `warning` 을 결과 배너 경고로 보인다.
 */
import { COMMUNITY_REPORT_ADMIN_ACTIONABLE } from "@/lib/admin/admin-ops-actionable-status";
import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyCommunityReportProcessed } from "@/lib/notifications/notify-community-moderation";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";

export type CommunityReportTargetType = "post" | "comment";
export type CommunityContentModerationAction = "hide" | "delete";

export type ResolveTargetReportsResult = {
  /** 닫은 신고 id */
  closedIds: string[];
  /** 종결·알림 중 실패가 있었음 (콘텐츠 조치는 그대로) */
  warning: boolean;
};

/** 처리 대기 신고 = 처리 대기 단일 정의 (재감사 v2 §3) */
const OPEN_REPORT_STATUSES = COMMUNITY_REPORT_ADMIN_ACTIONABLE;

export async function resolveOpenReportsForTargets(
  sb: SupabaseClient,
  req: Request | null,
  input: {
    targetType: CommunityReportTargetType;
    targetIds: readonly string[];
    action: CommunityContentModerationAction;
    actorId: string;
    reason: string;
  }
): Promise<ResolveTargetReportsResult> {
  const ids = [...new Set(input.targetIds.map((x) => String(x).trim()).filter(Boolean))];
  if (ids.length === 0) return { closedIds: [], warning: false };
  const reason = input.reason.trim().slice(0, 1000);
  let warning = false;
  const closed: Array<{ id: string; user_id: string | null; target_id: string; before_status: string }> = [];
  // PostgREST in() 길이 상한을 넘지 않게 나눠 처리
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    // 처리 전 상태(감사 기록 before) — 닫기는 아래 조건부 UPDATE 하나가 정한다
    const { data: openRows, error: readErr } = await sb
      .from("community_reports")
      .select("id, status")
      .eq("target_type", input.targetType)
      .in("target_id", chunk)
      .in("status", [...OPEN_REPORT_STATUSES]);
    if (readErr) {
      warning = true;
      continue;
    }
    const beforeStatus = new Map(((openRows ?? []) as Array<{ id: string; status: string }>).map((r) => [String(r.id), String(r.status)]));
    if (beforeStatus.size === 0) continue;
    const { data, error } = await sb
      .from("community_reports")
      .update({
        status: "resolved",
        processed_at: new Date().toISOString(),
        processed_by: input.actorId,
        decision_reason: reason,
        resolution_actions: [{ action: input.action, target_type: input.targetType, via: "content_moderation" }],
      })
      .eq("target_type", input.targetType)
      .in("target_id", chunk)
      .in("status", [...OPEN_REPORT_STATUSES])
      .select("id, user_id, target_id");
    if (error) {
      warning = true;
      continue;
    }
    for (const row of (data ?? []) as Array<{ id: string; user_id: string | null; target_id: string }>) {
      closed.push({ ...row, before_status: beforeStatus.get(String(row.id)) ?? "open" });
    }
  }
  for (const row of closed) {
    const audit = await appendCommunityAdminAudit(sb, req, {
      actorId: input.actorId,
      targetType: "community_report",
      targetId: String(row.id),
      action: "community_report.decision",
      reason: reason || null,
      before: { status: row.before_status, target_type: input.targetType, target_id: String(row.target_id) },
      after: {
        status: "resolved",
        via: "content_moderation",
        target_type: input.targetType,
        target_id: String(row.target_id),
        target_action: input.action,
      },
    });
    if (!audit.ok) warning = true;
  }
  for (const row of closed) {
    if (!row.user_id) continue;
    try {
      await notifyCommunityReportProcessed(sb, { reporterId: row.user_id, reportId: row.id });
    } catch {
      warning = true;
    }
  }
  return { closedIds: closed.map((r) => r.id), warning };
}

/**
 * 글 숨김·삭제 성공 뒤 그 글의 열린 신고를 닫는 공용 마무리 — 게시글 PATCH · 공지 PATCH(숨김·삭제) · 「공지 종료 + 글 숨기기」가 같이 쓴다.
 * 실패해도 조치는 그대로, `reportCloseWarning` 으로만 알린다.
 */
export async function closeOpenReportsAfterPostRemoval(
  sb: SupabaseClient,
  req: Request | null,
  input: { postId: string; action: CommunityContentModerationAction; actorId: string; reason: string | null }
): Promise<{ closedReportIds: string[]; reportCloseWarning: boolean }> {
  try {
    const closed = await resolveOpenReportsForTargets(sb, req, {
      targetType: "post",
      targetIds: [input.postId],
      action: input.action,
      actorId: input.actorId,
      reason: input.reason ?? "",
    });
    return { closedReportIds: closed.closedIds, reportCloseWarning: closed.warning };
  } catch (e) {
    console.error("[resolve-target-reports] post removal", e);
    return { closedReportIds: [], reportCloseWarning: true };
  }
}
