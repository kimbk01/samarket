/**
 * Admin Ops RT sourceTable → notification sound SSOT event_key.
 *
 * Only keys that exist in notification-sound-registry / Admin sound UI.
 * Sources without a distinct UI key fall back to admin_ops_received — 관리자 전용 업무 알림 소리
 * (알림 2단계 2026-12-03: 예전엔 회원 공지 소리 admin_notice_received 를 같이 써서 회원 공지 소리를 바꾸면 관리자 소리도 바뀌었다).
 */

import { getRegistryEvent } from "@/lib/notifications/notification-sound-registry";

/** Canonical Admin Ops sound fallback — must remain a registered SSOT event. */
export const ADMIN_OPS_SOUND_EVENT_FALLBACK = "admin_ops_received" as const;

const SOURCE_TABLE_TO_EVENT_KEY: Readonly<Record<string, string>> = {
  reports: "admin_report_received",
  store_reports: "admin_report_received",
  community_reports: "admin_report_received",
  point_charge_requests: "settlement_charge_requested",
  store_point_charge_requests: "settlement_charge_requested",
  // No distinct Admin UI event_key today — intentional fallback:
  // stores, feed_ad_requests, member_admin_note_threads, platform_admin_inquiries,
  // delivery_operation_alert_events,
  // support_messages (Phase 3 A1 — customer PUBLIC message; uses admin_ops_received)
};

/**
 * Resolve the SSOT event_key used for Admin Ops in-app sound asset lookup.
 * Does not decide eligibility (P0-D) or mute (P2-A8).
 */
export function resolveAdminOpsSoundEventKey(sourceTable: string): string {
  const table = String(sourceTable ?? "").trim();
  const mapped = table ? SOURCE_TABLE_TO_EVENT_KEY[table] : undefined;
  const key = mapped ?? ADMIN_OPS_SOUND_EVENT_FALLBACK;
  if (!getRegistryEvent(key)) {
    return ADMIN_OPS_SOUND_EVENT_FALLBACK;
  }
  return key;
}

/** Documented intentional fallback sources (no distinct Admin UI event row). */
export const ADMIN_OPS_SOUND_FALLBACK_SOURCES = [
  "stores",
  "feed_ad_requests",
  "member_admin_note_threads",
  "platform_admin_inquiries",
  "delivery_operation_alert_events",
  "support_messages",
  "business_cash_charge_requests",
] as const;

/** 관리자 운영 알림이 쓰는 소리 키 전부 — 잠금이 풀린 뒤 미리 디코드할 대상(`AdminOpsSoundBanner`). */
export const ADMIN_OPS_SOUND_EVENT_KEYS: readonly string[] = [
  ...new Set([...Object.values(SOURCE_TABLE_TO_EVENT_KEY), ADMIN_OPS_SOUND_EVENT_FALLBACK]),
];
