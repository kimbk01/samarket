/**
 * 자동 알림 현황 — 항목 목록 (화면·서버 공용 · 순수).
 * 항목 = 알림 항목 SSOT(`NOTIFICATION_ITEMS`)에서 관리자 발송·업데이트·시험 6개를 뺀 자동 항목. 개수는 표에서 센다(하드코딩 없음).
 */
import {
  NOTIFICATION_ITEMS,
  type NotificationItemAudience,
  type NotificationItemDefinition,
} from "@/lib/notifications/notification-item-registry";

/** 관리자가 직접 보내는 알림·업데이트 안내·시험 — 「알림 보내기」「발송 내역」에서 본다(설계 「자동 알림 현황」). */
export const NOTIFICATION_AUTO_EXCLUDED_ITEM_KEYS: ReadonlySet<string> = new Set([
  "campaign_notice",
  "campaign_system",
  "campaign_marketing",
  "app_release",
  "admin_notice_legacy",
  "admin_test",
]);

export function isAutoNotificationItem(item: NotificationItemDefinition): boolean {
  return !NOTIFICATION_AUTO_EXCLUDED_ITEM_KEYS.has(item.key);
}

export function listAutoNotificationItems(audience?: NotificationItemAudience): NotificationItemDefinition[] {
  return NOTIFICATION_ITEMS.filter((i) => isAutoNotificationItem(i) && (!audience || i.audience === audience));
}

/** 탭 옆 숫자 = 항목 수 */
export function listAutoNotificationItemCounts(): Record<NotificationItemAudience, number> {
  const counts: Record<NotificationItemAudience, number> = { member: 0, owner: 0, admin: 0 };
  for (const i of listAutoNotificationItems()) counts[i.audience] += 1;
  return counts;
}
