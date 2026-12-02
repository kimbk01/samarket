/**
 * 알림 1단계 보완 — 푸시 기기 화면 「최근 푸시」 알림 이름 (표시 전용).
 * `notification_deliveries.event_type` 은 개발 코드(call_ringing 등) — 화면에 그대로 쓰지 않는다.
 * 목록 = 운영 DB 최근 30일 실제 값 19종(2026-12-02 조회) + 시험 푸시 + 관리자 수신 종류(ADMIN_RECIPIENT_NOTIFICATION_TYPES).
 * 모르는 값은 「목록에 없는 알림」 + 원문.
 */
import type { MessageKey } from "@/lib/i18n/message-key";

export const PUSH_DELIVERY_EVENT_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  call_ringing: "admin_notif_snd_push_ev_call_ringing",
  call_end: "admin_notif_snd_push_ev_call_end",
  call_answered_elsewhere: "admin_notif_snd_push_ev_call_answered_elsewhere",
  call_reject: "admin_notif_snd_push_ev_call_reject",
  call_cancel: "admin_notif_snd_push_ev_call_cancel",
  call_missed_terminal: "admin_notif_snd_push_ev_call_missed_terminal",
  missed_call: "admin_notif_snd_push_ev_missed_call",
  chat_message: "admin_notif_snd_push_ev_chat_message",
  group_message: "admin_notif_snd_push_ev_group_message",
  admin_notice: "admin_notif_snd_push_ev_admin_notice",
  community_activity: "admin_notif_snd_push_ev_community_activity",
  order_status: "admin_notif_snd_push_ev_order_status",
  trade_status: "admin_notif_snd_push_ev_trade_status",
  trade_message: "admin_notif_snd_push_ev_trade_message",
  support_admin_replied: "admin_notif_snd_push_ev_support_admin_replied",
  support_case_resolved: "admin_notif_snd_push_ev_support_case_resolved",
  admin_test: "admin_notif_snd_push_ev_admin_test",
  request_budget_alert: "admin_notif_snd_push_ev_request_budget_alert",
  support_customer_replied: "admin_notif_snd_push_ev_support_customer_replied",
  support_case_assigned: "admin_notif_snd_push_ev_support_case_assigned",
  settlement_commission_review: "admin_notif_snd_push_ev_settlement_commission_review",
  settlement_financial_exception: "admin_notif_snd_push_ev_settlement_financial_exception",
  store_core_info_changed: "admin_notif_snd_push_ev_store_core_info_changed",
  store_application_submitted: "admin_notif_snd_push_ev_store_application_submitted",
};

export type PushDeliveryEventLabel =
  | { known: true; key: MessageKey }
  | { known: false; key: MessageKey; raw: string | null };

export function pushDeliveryEventLabel(eventType: string | null | undefined): PushDeliveryEventLabel {
  const raw = typeof eventType === "string" && eventType.trim() ? eventType.trim() : null;
  const key = raw ? PUSH_DELIVERY_EVENT_LABEL_KEYS[raw] : undefined;
  return key ? { known: true, key } : { known: false, key: "admin_notif_snd_push_ev_unlisted", raw };
}
