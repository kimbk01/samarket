/**
 * 알림 1단계 보완 — 푸시 기기 화면 「최근 푸시」 알림 이름 (표시 전용).
 * `notification_deliveries.event_type` 은 개발 코드(call_ringing 등) — 화면에 그대로 쓰지 않는다.
 * 1순위: 알림 항목표(`NOTIFICATION_ITEMS` — 자동 알림 현황과 같은 이름)에서 그 종류가 한 항목에만 맞으면 그 이름.
 *        관리자가 받는 종류는 관리자 항목만 본다.
 * 2순위: 아래 표 — 항목표에 없거나(통화 신호·예산 경보) 여러 항목이 같은 푸시 종류를 쓰는 것(chat_message 등).
 * 표 범위 = 운영 DB 최근 30일 실제 값 19종(2026-12-02 조회) + 관리자 수신 종류. 모르는 값은 「목록에 없는 알림」 + 원문.
 */
import { isAdminRecipientNotificationType } from "@/lib/admin/notifications/admin-notification-kinds";
import { NOTIFICATION_ITEMS } from "@/lib/notifications/notification-item-registry";
import type { MessageKey } from "@/lib/i18n/message-key";

export const PUSH_DELIVERY_EVENT_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  call_ringing: "admin_notif_snd_push_ev_call_ringing",
  call_end: "admin_notif_snd_push_ev_call_end",
  call_answered_elsewhere: "admin_notif_snd_push_ev_call_answered_elsewhere",
  call_reject: "admin_notif_snd_push_ev_call_reject",
  call_cancel: "admin_notif_snd_push_ev_call_cancel",
  call_missed_terminal: "admin_notif_snd_push_ev_call_missed_terminal",
  chat_message: "admin_notif_snd_push_ev_chat_message",
  group_message: "admin_notif_snd_push_ev_group_message",
  admin_notice: "admin_notif_snd_push_ev_admin_notice",
  community_activity: "admin_notif_snd_push_ev_community_activity",
  order_status: "admin_notif_snd_push_ev_order_status",
  trade_status: "admin_notif_snd_push_ev_trade_status",
  request_budget_alert: "admin_notif_snd_push_ev_request_budget_alert",
  data_backup_overdue: "admin_notif_snd_push_ev_data_backup_overdue",
  data_backup_delete_requested: "admin_notif_snd_push_ev_data_backup_delete_requested",
  data_backup_unregistered: "admin_notif_snd_push_ev_data_backup_unregistered",
  support_case_assigned: "admin_notif_snd_push_ev_support_case_assigned",
};

export type PushDeliveryEventLabel =
  | { known: true; item: { ko: string; en: string } }
  | { known: true; key: MessageKey }
  | { known: false; key: MessageKey; raw: string | null };

/** 그 푸시 종류가 알림 항목표의 한 항목에만 맞을 때 그 항목 이름. */
function uniqueItemLabel(eventType: string): { ko: string; en: string } | null {
  const adminOnly = isAdminRecipientNotificationType(eventType);
  const hits = NOTIFICATION_ITEMS.filter(
    (i) =>
      (!adminOnly || i.audience === "admin") &&
      [i.match, ...(i.alsoMatch ?? [])].some((m) => m.eventTypes.includes(eventType))
  );
  return hits.length === 1 ? { ko: hits[0].labelKo, en: hits[0].labelEn } : null;
}

export function pushDeliveryEventLabel(eventType: string | null | undefined): PushDeliveryEventLabel {
  const raw = typeof eventType === "string" && eventType.trim() ? eventType.trim() : null;
  if (!raw) return { known: false, key: "admin_notif_snd_push_ev_unlisted", raw: null };
  const item = uniqueItemLabel(raw);
  if (item) return { known: true, item };
  const key = PUSH_DELIVERY_EVENT_LABEL_KEYS[raw];
  return key ? { known: true, key } : { known: false, key: "admin_notif_snd_push_ev_unlisted", raw };
}
