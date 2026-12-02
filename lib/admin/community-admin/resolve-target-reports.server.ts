import "server-only";

/**
 * 콘텐츠 조치 → 그 대상의 열린 신고 자동 종결 (정보 공유 단독 운영 설계 v2 §4-3 C5 · 시안 §4-4 「숨기기·삭제 시 그 글의 열린 신고 자동 종결」).
 *
 * 관리자가 신고함 밖(게시글·댓글 화면·일괄 처리)에서 글·댓글을 숨기거나 지우면, 그 대상의 처리 대기(`open`)·검토 중(`reviewing`) 신고를
 * 신고 처리 함수(`admin_community_report_decide`)가 닫을 때와 같은 칸으로 「신고 인정(resolved)」 처리한다.
 * - 조건부 UPDATE 한 번(상태가 open·reviewing 인 행만) — 동시에 신고함에서 처리된 행은 건드리지 않는다.
 * - 신고자에게는 신고함과 같은 「처리 완료」 알림만 보낸다 (조치 내용·피신고자 비공개 · O-11).
 * - 실패해도 콘텐츠 조치는 되돌리지 않는다 — 호출처가 `warning` 을 결과 배너 경고로 보인다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyCommunityReportProcessed } from "@/lib/notifications/notify-community-moderation";

export type CommunityReportTargetType = "post" | "comment";
export type CommunityContentModerationAction = "hide" | "delete";

export type ResolveTargetReportsResult = {
  /** 닫은 신고 id */
  closedIds: string[];
  /** 종결·알림 중 실패가 있었음 (콘텐츠 조치는 그대로) */
  warning: boolean;
};

const OPEN_REPORT_STATUSES = ["open", "reviewing"] as const;

export async function resolveOpenReportsForTargets(
  sb: SupabaseClient,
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
  const closed: Array<{ id: string; user_id: string | null }> = [];
  // PostgREST in() 길이 상한을 넘지 않게 나눠 처리
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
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
      .select("id, user_id");
    if (error) {
      warning = true;
      continue;
    }
    for (const row of (data ?? []) as Array<{ id: string; user_id: string | null }>) closed.push(row);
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
