import type { MessageKey } from "@/lib/i18n/messages";

export const AUTO_ACTION_TYPE_KEYS: Record<string, MessageKey> = {
  "": "admin_del_alert_auto_off",
  auto_hold_settlement: "admin_del_alert_auto_hold_settlement",
  auto_flag_order: "admin_del_alert_auto_flag_order",
  auto_reassign_rider: "admin_del_alert_auto_reassign_rider",
  auto_escalate: "admin_del_alert_auto_escalate",
  auto_assign_admin: "admin_del_alert_auto_assign_admin",
  auto_mark_attention: "admin_del_alert_auto_mark_attention",
  auto_mute: "admin_del_alert_auto_mute",
};

/** 재감사 D-7: 배달 경고 처리 기록 종류 (`delivery_operation_alert_event_logs.action_type`) — 영어 원문 노출 금지. */
export const DELIVERY_ALERT_LOG_ACTION_KEYS: Record<string, MessageKey> = {
  created: "admin_del_alert_log_act_created",
  acknowledged: "admin_del_alert_log_act_acknowledged",
  assigned: "admin_del_alert_log_act_assigned",
  unassigned: "admin_del_alert_log_act_unassigned",
  escalated: "admin_del_alert_log_act_escalated",
  muted: "admin_del_alert_log_act_muted",
  resolved: "admin_del_alert_log_act_resolved",
  auto_resolved: "admin_del_alert_log_act_auto_resolved",
  status_changed: "admin_del_alert_log_act_status_changed",
  note_updated: "admin_del_alert_log_act_note_updated",
  repeated: "admin_del_alert_log_act_repeated",
  auto_action: "admin_del_alert_log_act_auto_action",
};

export const DELIVERY_ALERT_BANNER_KEYS: Record<string, MessageKey> = {
  kill_switch_off: "admin_del_alert_banner_kill_switch_off",
  dangerous_instant_execution_risk: "admin_del_alert_banner_dangerous_instant",
  stale_pending_approval: "admin_del_alert_banner_stale_pending",
  failed_actions_need_attention: "admin_del_alert_banner_failed_retry",
  today_failed_present: "admin_del_alert_banner_today_failed",
  possible_operator_backlog: "admin_del_alert_banner_operator_backlog",
};

export function resolveDeliveryAlertBannerLabel(
  t: (key: MessageKey) => string,
  code: string
): string {
  const key = DELIVERY_ALERT_BANNER_KEYS[code];
  // 감사 T-16 — 모르는 코드는 영어 원문 대신 일반 문구
  return t(key ?? "admin_dipick_final_c_alert_banner_unknown");
}
