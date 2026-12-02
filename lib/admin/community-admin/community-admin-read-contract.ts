/**
 * 커뮤니티 Admin 조회 화면 계약 (작성자·운영 기록·통계·포인트) — 클라이언트·서버 공용 상수.
 * SQL `admin_community_is_audit_target` (최신 정의 20271202240100_moim_admin_close_audit_targets.sql) 과 같은 목록을 유지한다.
 */

/** 운영 기록(감사) 대상 유형 — 정확히 일치 */
export const COMMUNITY_AUDIT_TARGET_TYPES = [
  "community_post",
  "community_comment",
  "community_report",
  "community_sanction",
  "sanction",
  "community_topic",
  "community_section",
  "community_settings",
  "point_promotion_order",
  "community_promotion_order",
  "user_points",
  "point_charge_request",
  "community_notice",
  /**
   * 정보 공유 4단계 C14 (2026-12-02) — 모임 어드민 조치(DB `moim__admin_log` → audit_logs target_type `moim`, action `moim.admin_*`·
   * 목록 CSV `moim.csv_export`)와 포인트 정책 저장(`/api/admin/point-policies/**` → `community_point_policy`·`point_event_policy`·
   * `point_probability_rule`, action `<대상>.create|update|activate|deactivate|delete`).
   */
  "moim",
  "community_point_policy",
  "point_event_policy",
  "point_probability_rule",
] as const;

/** 운영 기록 대상 유형 접두 (외부 글 가져오기: inbox·rule·source·board·draft·job) */
export const COMMUNITY_AUDIT_TARGET_PREFIXES = ["community_import"] as const;

export function isCommunityAuditTargetType(t: string | null | undefined): boolean {
  const s = String(t ?? "");
  if ((COMMUNITY_AUDIT_TARGET_TYPES as readonly string[]).includes(s)) return true;
  return COMMUNITY_AUDIT_TARGET_PREFIXES.some((p) => s.startsWith(p));
}

/** PostgREST `or()` 식 — 커뮤니티 감사 대상 */
export function communityAuditTargetOrFilter(): string {
  return [
    `target_type.in.(${COMMUNITY_AUDIT_TARGET_TYPES.join(",")})`,
    ...COMMUNITY_AUDIT_TARGET_PREFIXES.map((p) => `target_type.like.${p}*`),
  ].join(",");
}

/** 커뮤니티 관련 포인트 원장 유형 (`point_ledger.related_type`) */
export const COMMUNITY_POINT_RELATED_TYPES = [
  "community_reward",
  "community_reclaim",
  "promotion_order",
  "admin_manual",
] as const;
export type CommunityPointRelatedType = (typeof COMMUNITY_POINT_RELATED_TYPES)[number];

export function isCommunityPointRelatedType(t: string | null | undefined): t is CommunityPointRelatedType {
  return (COMMUNITY_POINT_RELATED_TYPES as readonly string[]).includes(String(t ?? ""));
}

/** 작성자 목록 정렬 (RPC `admin_community_members.p_sort`) */
export const COMMUNITY_MEMBER_SORTS = ["recent", "posts", "comments", "joined", "nickname"] as const;
export type CommunityMemberSort = (typeof COMMUNITY_MEMBER_SORTS)[number];

/** 계정 정지로 보는 `profiles.status` */
export const COMMUNITY_SUSPENDED_ACCOUNT_STATUSES = ["suspended", "blocked"] as const;

/** 운영 기록 조치 라벨 i18n 키 — 화면은 키가 없으면 「기타 조치」로 표시 */
export function communityAuditActionLabelKey(action: string | null | undefined): string {
  return `admin_community_audit_action.${String(action ?? "").trim() || "unknown"}`;
}

/**
 * 조회성 운영 기록 — 운영 통계 「관리자 조치」 수에서 뺀다(운영 기록 화면에는 그대로 보임 · 재감사 낮음 10).
 * SQL `admin_community_is_view_action` (20271202240100) 과 같은 규칙: action 끝이 `.csv_export`·`.export`·`.view`·`.content_view`.
 */
export const COMMUNITY_AUDIT_VIEW_ACTION_RE = /\.(csv_export|export|view|content_view)$/;

export function isCommunityAuditViewAction(action: string | null | undefined): boolean {
  return COMMUNITY_AUDIT_VIEW_ACTION_RE.test(String(action ?? ""));
}
