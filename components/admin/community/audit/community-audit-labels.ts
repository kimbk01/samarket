/**
 * 커뮤니티 운영 기록 표시 라벨 (설계 §C-20 · §E-7) — 조치·대상 유형을 한국어로, 대상 화면 링크로.
 * 원시 action·target_type 은 화면 1차 정보로 쓰지 않는다 (기술 정보에서만). Client-safe.
 */

import { translate, type MessageKey } from "@/lib/i18n/messages";

/** 라벨 번역 함수 — 화면은 `useI18n().t` 를 넘긴다. 생략하면 한국어(기존 호출부 동작 유지) */
export type AuditTr = (key: MessageKey) => string;
const AUDIT_KO: AuditTr = (key) => translate("ko", key);

/** 정확히 일치하는 조치 */
const ACTION_EXACT: Record<string, MessageKey> = {
  "community_post.status_hidden": "admin_community_audit_action_post_hidden",
  "community_post.status_active": "admin_community_audit_action_post_reopened",
  "community_post.status_deleted": "admin_community_audit_action_post_deleted",
  "community_post.hard_delete": "admin_community_audit_action_post_hard_deleted",
  "community_post.content_update": "admin_community_audit_action_post_admin_edit",
  "community_post.image_delete": "admin_community_audit_action_post_image_deleted",
  "community_post.update": "admin_community_audit_action_post_info_changed",
  "community_post.pin": "admin_community_audit_action_post_pinned",
  "community_post.unpin": "admin_community_audit_action_post_unpinned",
  "community_comment.status_hidden": "admin_community_audit_action_comment_hidden",
  "community_comment.status_active": "admin_community_audit_action_comment_reopened",
  "community_comment.status_deleted": "admin_community_audit_action_comment_deleted",
  "community_report.decision": "admin_community_audit_action_report_decision",
  "community_sanction.apply_warning": "admin_community_audit_action_warning",
  "community_sanction.apply_community_restriction": "admin_community_audit_action_restriction",
  "community_sanction.revoke": "admin_community_audit_action_restriction_lifted",
  // 정보 공유 어드민 4단계 C9·C10
  "community_sanction.withdraw_warning": "admin_info_share_audit_warning_withdrawn",
  "community_sanction.change_period": "admin_info_share_audit_restriction_period",
  "community_appeal.accepted": "admin_info_share_audit_appeal_accepted",
  "community_appeal.rejected": "admin_info_share_audit_appeal_rejected",
  "community_promotion_order.pause": "admin_community_audit_action_promo_paused",
  "community_promotion_order.resume": "admin_community_audit_action_promo_resumed",
  "community_promotion_order.end": "admin_community_audit_action_promo_ended",
  "point_promotion_order.end": "admin_community_audit_action_promo_ended",
  "point_promotion_order.pause": "admin_community_audit_action_promo_paused",
  "point_promotion_order.resume": "admin_community_audit_action_promo_resumed",
  admin_point_credit: "admin_community_audit_action_point_credit",
  admin_point_debit: "admin_community_audit_action_point_debit",
  admin_point_reconcile: "admin_community_audit_action_point_reconcile",
  approve: "admin_community_audit_action_charge_approved",
  approved: "admin_community_audit_action_charge_approved",
  rejected: "admin_community_audit_action_charge_rejected",
  on_hold: "admin_community_audit_action_charge_on_hold",
  admin_memo_update: "admin_community_audit_action_charge_memo_edit",
  "community_topic.create": "admin_community_audit_action_topic_created",
  "community_topic.update": "admin_community_audit_action_topic_changed",
  "community_topic.delete": "admin_community_audit_action_topic_deleted",
  "community_section.create": "admin_community_audit_action_section_created",
  "community_section.update": "admin_community_audit_action_section_changed",
  "community_section.delete": "admin_community_audit_action_section_deleted",
  "community_settings.update": "admin_community_audit_action_settings_changed",
  "community_settings.neighborhood_section_update": "admin_community_audit_action_settings_changed",
  "community_settings.neighborhood_filter_update": "admin_community_audit_action_settings_changed",
  "community_notice.create": "admin_community_audit_action_notice_created",
  "community_notice.update": "admin_community_audit_action_notice_updated",
  "community_notice.end": "admin_community_audit_action_notice_ended",
  "community_import.job_create": "admin_community_audit_action_import_job_started",
  "community_import.job_cancel": "admin_community_audit_action_import_job_cancelled",
  "community_import.job_retry_failed": "admin_community_audit_action_import_job_retried",
  "community_import.inbox_status": "admin_community_audit_action_import_status_changed",
  "community_import.draft_save": "admin_community_audit_action_import_draft_edited",
  "community_import.rule_toggle": "admin_community_audit_action_import_rule_toggled",
  // 정보 공유 4단계 C14 — 모임 조치 (DB moim__admin_log action `moim.<type>`)
  "moim.admin_closed": "admin_community_audit_action_moim_closed",
  "moim.admin_deleted": "admin_community_audit_action_moim_deleted",
  "moim.admin_restored": "admin_community_audit_action_moim_restored",
  "moim.admin_info_updated": "admin_community_audit_action_moim_info_updated",
  "moim.admin_sanction_applied": "admin_community_audit_action_moim_sanction_applied",
  "moim.admin_sanction_revoked": "admin_community_audit_action_moim_sanction_revoked",
  "moim.admin_report_actioned": "admin_community_audit_action_moim_report_decision",
  "moim.admin_report_dismissed": "admin_community_audit_action_moim_report_decision",
  "moim.admin_report_reviewing": "admin_community_audit_action_moim_report_decision",
  "moim.admin_host_assigned": "admin_community_audit_action_moim_host_changed",
  "moim.admin_host_request_approved": "admin_community_audit_action_moim_host_changed",
  "moim.admin_host_request_declined": "admin_community_audit_action_moim_host_changed",
  "moim.admin_role_changed": "admin_community_audit_action_moim_member_changed",
  "moim.admin_member_removed": "admin_community_audit_action_moim_member_changed",
  "moim.admin_member_banned": "admin_community_audit_action_moim_member_changed",
  "moim.admin_member_unbanned": "admin_community_audit_action_moim_member_changed",
  "moim.admin_schedule_cancelled": "admin_community_audit_action_moim_content_changed",
  "moim.admin_policies_updated": "admin_community_audit_action_moim_policies_updated",
  "moim.admin_category_created": "admin_community_audit_action_moim_category_changed",
  "moim.admin_category_updated": "admin_community_audit_action_moim_category_changed",
  "moim.csv_export": "admin_community_audit_action_moim_csv_export",
  // 포인트 정책 저장 (`/api/admin/point-policies/**`)
  "community_point_policy.create": "admin_community_audit_action_point_policy_changed",
  "community_point_policy.update": "admin_community_audit_action_point_policy_changed",
  "community_point_policy.activate": "admin_community_audit_action_point_policy_toggled",
  "community_point_policy.deactivate": "admin_community_audit_action_point_policy_toggled",
  "point_event_policy.activate": "admin_community_audit_action_point_policy_toggled",
  "point_event_policy.deactivate": "admin_community_audit_action_point_policy_toggled",
};

/** 접두 일치 (위에서 못 찾을 때) */
const ACTION_PREFIX: [string, MessageKey][] = [
  ["community_topic.", "admin_community_audit_action_topic_changed"],
  ["community_section.", "admin_community_audit_action_section_changed"],
  ["community_settings.", "admin_community_audit_action_settings_changed"],
  ["community_import", "admin_community_audit_action_import_changed"],
  ["community_notice.", "admin_community_audit_action_notice_changed"],
  ["community_post.", "admin_community_audit_action_post_action"],
  ["community_comment.", "admin_community_audit_action_comment_action"],
  // 모임 콘텐츠 조치 `moim.admin_<type>_<action>` · 메신저 방 조치 `moim.admin_messenger_*` 등 — 나머지 모임 조치
  ["moim.admin_post_", "admin_community_audit_action_moim_content_changed"],
  ["moim.admin_comment_", "admin_community_audit_action_moim_content_changed"],
  ["moim.admin_album_", "admin_community_audit_action_moim_content_changed"],
  ["moim.admin_schedule_", "admin_community_audit_action_moim_content_changed"],
  ["moim.admin_messenger_", "admin_community_audit_action_moim_content_changed"],
  ["moim.", "admin_community_audit_action_moim_action"],
  ["community_point_policy.", "admin_community_audit_action_point_policy_changed"],
  ["point_event_policy.", "admin_community_audit_action_point_policy_changed"],
  ["point_probability_rule.", "admin_community_audit_action_point_policy_changed"],
];

export function communityAuditActionLabel(action: string | null | undefined, t: AuditTr = AUDIT_KO): string {
  const a = String(action ?? "").trim();
  if (!a) return t("admin_community_audit_action_other_action");
  const hit = ACTION_EXACT[a];
  if (hit) return t(hit);
  for (const [p, label] of ACTION_PREFIX) if (a.startsWith(p)) return t(label);
  return t("admin_community_audit_action_other_action");
}

/** 대상 유형 (필터 선택지 순서) */
export const COMMUNITY_AUDIT_TARGET_LABELS: { value: string; labelKey: MessageKey }[] = [
  { value: "community_post", labelKey: "admin_community_audit_target_post" },
  { value: "community_comment", labelKey: "admin_community_audit_target_comment" },
  { value: "community_report", labelKey: "admin_community_audit_target_report" },
  { value: "community_sanction", labelKey: "admin_community_audit_target_community_sanction" },
  { value: "sanction", labelKey: "admin_community_audit_target_sanction" },
  { value: "community_topic", labelKey: "admin_community_audit_target_topic" },
  { value: "community_section", labelKey: "admin_community_audit_target_section" },
  { value: "community_settings", labelKey: "admin_community_audit_target_settings" },
  { value: "community_notice", labelKey: "admin_community_audit_target_notice" },
  { value: "community_promotion_order", labelKey: "admin_community_audit_target_post_promotion" },
  { value: "point_promotion_order", labelKey: "admin_community_audit_target_promotion_order" },
  { value: "user_points", labelKey: "admin_community_audit_target_user_points" },
  { value: "point_charge_request", labelKey: "admin_community_audit_target_charge_request" },
  { value: "moim", labelKey: "admin_community_audit_target_moim" },
  { value: "community_point_policy", labelKey: "admin_community_audit_target_point_policy" },
  { value: "point_event_policy", labelKey: "admin_community_audit_target_point_event_policy" },
  { value: "point_probability_rule", labelKey: "admin_community_audit_target_point_probability_rule" },
];

export function communityAuditTargetLabel(type: string | null | undefined, t: AuditTr = AUDIT_KO): string {
  const s = String(type ?? "");
  const hit = COMMUNITY_AUDIT_TARGET_LABELS.find((x) => x.value === s);
  if (hit) return t(hit.labelKey);
  if (s.startsWith("community_import")) return t("admin_community_audit_target_import");
  return t("admin_community_audit_target_other");
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 대상 → Admin 화면 링크 (없으면 null).
 * `after` = 감사 행 after_json — 모임 조치는 대상 id 가 신고·제재·회원 id 일 수 있어 `after.moim_id`(DB `moim__admin_log` 가 넣음)로 모임 상세를 연다.
 */
export function communityAuditTargetHref(
  type: string | null | undefined,
  id: string | null | undefined,
  after?: Record<string, unknown> | null
): string | null {
  const t = String(type ?? "");
  const raw = String(id ?? "").trim();
  const enc = encodeURIComponent(raw);
  switch (t) {
    case "moim": {
      const moimId = typeof after?.moim_id === "string" ? after.moim_id.trim() : "";
      if (UUID_RE.test(moimId)) return `/admin/community/moims/${encodeURIComponent(moimId)}?tab=events`;
      return "/admin/community/moims";
    }
    case "community_point_policy":
    case "point_event_policy":
    case "point_probability_rule":
      return "/admin/community/point-policies";
    case "community_post":
      return raw ? `/admin/community/posts/${enc}` : "/admin/community/posts";
    case "community_comment":
      return raw ? `/admin/community/comments?commentId=${enc}` : "/admin/community/comments";
    case "community_report":
      return raw ? `/admin/community/reports?reportId=${enc}` : "/admin/community/reports";
    case "community_sanction":
    case "sanction":
      return raw ? `/admin/community/restrictions?sanctionId=${enc}` : "/admin/community/restrictions";
    case "community_topic":
      return "/admin/community/topics";
    case "community_section":
      return "/admin/community/sections";
    case "community_settings":
      return "/admin/community/settings";
    case "community_notice":
      return "/admin/community/notices";
    case "community_promotion_order":
    case "point_promotion_order":
      return raw ? `/admin/community/ads?group=promotion&q=${enc}` : "/admin/community/ads?group=promotion";
    case "user_points":
      return raw ? `/admin/community/points?userId=${enc}&period=all` : "/admin/community/points";
    case "point_charge_request":
      return raw ? `/admin/community/point-charges?status=all&requestId=${enc}` : "/admin/community/point-charges?status=all";
    default:
      return t.startsWith("community_import") ? "/admin/community/external-import" : null;
  }
}

/** 전후 비교에서 보여 줄 필드 이름 (모르는 키는 그대로 기술 정보로) */
const FIELD_LABELS: Record<string, MessageKey> = {
  status: "admin_community_audit_field_status",
  title: "admin_community_audit_field_title",
  content: "admin_community_audit_field_content",
  topic_id: "admin_community_audit_field_topic_id",
  is_reported: "admin_community_audit_field_is_reported",
  reason: "admin_community_audit_field_reason",
  order_status: "admin_community_audit_field_order_status",
  end_at: "admin_community_audit_field_end_at",
  start_at: "admin_community_audit_field_start_at",
  fault: "admin_community_audit_field_fault",
  refund_points: "admin_community_audit_field_refund_points",
  amount: "admin_community_audit_field_amount",
  request_status: "admin_community_audit_field_request_status",
  restriction: "admin_community_audit_field_restriction",
  sanction_type: "admin_community_audit_field_sanction_type",
  revoked_at: "admin_community_audit_field_revoked_at",
  name: "admin_community_audit_field_name",
  is_active: "admin_community_audit_field_is_active",
  sort_order: "admin_community_audit_field_sort_order",
  pinned_scope: "admin_community_audit_field_pinned_scope",
  decision: "admin_community_audit_field_decision",
};

export function communityAuditFieldLabel(key: string, t: AuditTr = AUDIT_KO): string | null {
  const k = FIELD_LABELS[key];
  return k ? t(k) : null;
}
