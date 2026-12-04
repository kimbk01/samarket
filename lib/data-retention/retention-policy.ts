/**
 * 운영 기록 표 보관 기간 — 단일 정의 (SSOT · 순수, 화면 공용).
 *
 * 근거: 어드민 감사 2026-12-03 §5-8 「보관 기간 결정안」(결정 7) · R1·R2·NS9.
 * 실행: 매일 1회 `/api/cron/data-retention` (`lib/data-retention/data-retention-run.server.ts`).
 *
 * - 기본은 **시험 실행**(대상 수만 셈). 실제 삭제·이동은 운영 환경변수 `DATA_RETENTION_DELETE_ENABLED=1` 일 때만
 *   (Owner 승인 뒤 Vercel 설정 — 병합만으로는 지워지지 않는다).
 * - 표마다 한 번에 최대 `DATA_RETENTION_BATCH_LIMIT` 행.
 * - 표 이름·시각 칸 = 저장소 마이그레이션 최신 정의 + 2026-12-04 운영 칸 확인.
 * - 메시지(회원 콘텐츠)·통화 기록(`community_messenger_call_logs`)은 자동 삭제하지 않는다 (`DATA_RETENTION_EXCLUDED_TABLES`).
 * - 2026-12-04 결정: 앱 진입 실패(기록 코드가 30일 정리)·메신저 지표(DB 함수가 14일 정리)·광고 노출·클릭 원본 3종(성과 보고서가 읽음)도 제외 목록으로.
 * - 작업 백업(`archive.data_backups`)은 여기서 지우지 않는다 — 기한 지남 알림 + 삭제 요청만(docs/data-backup-retention-ssot.md).
 */
import type { MessageKey } from "@/lib/i18n/message-key";
import { isEnvFlagOn } from "@/lib/env/env-flag";

export const DATA_RETENTION_BATCH_LIMIT = 5000;

export type DataRetentionMode =
  /** 기한 지난 행을 표에서 바로 지운다 */
  | "delete"
  /** archive 스키마로 옮긴 뒤 지운다 (DB 함수 `data_retention_archive_audit_logs`) */
  | "archive_then_delete";

export type DataRetentionTarget = {
  key: string;
  table: string;
  /** 이 시각이 기준 시각보다 이른 행이 대상. null 인 행은 대상이 아니다(예: 보관 표시 안 한 관리자 알림). */
  timeColumn: string;
  days: number;
  mode: DataRetentionMode;
  labelKey: MessageKey;
};

export const DATA_RETENTION_TARGETS: readonly DataRetentionTarget[] = [
  { key: "call_signals", table: "community_messenger_call_signals", timeColumn: "created_at", days: 30, mode: "delete", labelKey: "admin_data_retention_target_call_signals" },
  { key: "call_events", table: "community_messenger_call_events", timeColumn: "created_at", days: 180, mode: "delete", labelKey: "admin_data_retention_target_call_events" },
  { key: "call_participants", table: "community_messenger_call_session_participants", timeColumn: "created_at", days: 180, mode: "delete", labelKey: "admin_data_retention_target_call_participants" },
  { key: "notification_deliveries", table: "notification_deliveries", timeColumn: "created_at", days: 180, mode: "delete", labelKey: "admin_data_retention_target_notification_deliveries" },
  { key: "notification_campaign_deliveries", table: "notification_campaign_deliveries", timeColumn: "created_at", days: 180, mode: "delete", labelKey: "admin_data_retention_target_campaign_deliveries" },
  { key: "notification_events", table: "notification_events", timeColumn: "created_at", days: 180, mode: "delete", labelKey: "admin_data_retention_target_notification_events" },
  { key: "admin_notifications", table: "admin_notifications", timeColumn: "archived_at", days: 90, mode: "delete", labelKey: "admin_data_retention_target_admin_notifications" },
  { key: "audit_logs", table: "audit_logs", timeColumn: "created_at", days: 730, mode: "archive_then_delete", labelKey: "admin_data_retention_target_audit_logs" },
  /** 어드민 재감사 v2 §2-7 결정 6 (2026-12-04) — insert 만 하는 기록 표 */
  { key: "phone_otp_delivery_events", table: "phone_otp_delivery_events", timeColumn: "created_at", days: 90, mode: "delete", labelKey: "admin_data_retention_target_phone_otp_events" },
  { key: "chat_event_logs", table: "chat_event_logs", timeColumn: "created_at", days: 90, mode: "delete", labelKey: "admin_data_retention_target_chat_event_logs" },
  { key: "launch_intro_events", table: "launch_intro_events", timeColumn: "created_at", days: 180, mode: "delete", labelKey: "admin_data_retention_target_launch_intro_events" },
  /**
   * 2026-12-05 권장안(Owner 「권장안으로 구현」) — 보관 기간 미정 6개 정리.
   * 채팅 알림 발송 기록 = 알림 발송 기록(notification_deliveries)과 같은 180일 · 운영 지표 경보 = 알림 이벤트와 같은 180일.
   */
  { key: "notification_logs", table: "notification_logs", timeColumn: "created_at", days: 180, mode: "delete", labelKey: "admin_data_retention_target_notification_logs" },
  { key: "recommendation_alert_events", table: "recommendation_alert_events", timeColumn: "created_at", days: 180, mode: "delete", labelKey: "admin_data_retention_target_recommendation_alerts" },
];

/** 자동 삭제하지 않는 표 (화면에 「삭제 안 함」으로 보인다) */
export const DATA_RETENTION_EXCLUDED_TABLES: readonly { table: string; reasonKey: MessageKey }[] = [
  { table: "community_messenger_call_logs", reasonKey: "admin_data_retention_excluded_call_logs" },
  { table: "community_messenger_call_sessions", reasonKey: "admin_data_retention_excluded_call_logs" },
  { table: "community_messenger_messages", reasonKey: "admin_data_retention_excluded_messages" },
  { table: "chat_messages", reasonKey: "admin_data_retention_excluded_messages" },
  { table: "product_chat_messages", reasonKey: "admin_data_retention_excluded_messages" },
  { table: "order_chat_messages", reasonKey: "admin_data_retention_excluded_messages" },
  { table: "community_chat_messages", reasonKey: "admin_data_retention_excluded_messages" },
  { table: "group_messages", reasonKey: "admin_data_retention_excluded_messages" },
  { table: "meeting_open_chat_messages", reasonKey: "admin_data_retention_excluded_messages" },
  { table: "support_messages", reasonKey: "admin_data_retention_excluded_messages" },
  /** 같은 원칙 — 기존 기록 코드(`lib/telemetry/entry-failure-store.server.ts`)가 30일 지난 행을 지움 */
  { table: "app_entry_failures", reasonKey: "admin_data_retention_excluded_entry_failures" },
  /** 같은 표를 두 곳에서 다르게 정의하지 않는다 — DB 함수 `cm_monitoring_rollup_add` 가 이미 14일 지난 행을 지움 */
  { table: "cm_monitoring_rollup_hourly", reasonKey: "admin_data_retention_excluded_monitoring_rollup" },
  /** 광고 성과 보고서가 원본을 읽음 — 집계 표를 만든 뒤 다시 정함 (2026-12-04 결정) */
  { table: "delivery_ad_impression_events", reasonKey: "admin_data_retention_excluded_ad_raw" },
  { table: "delivery_ad_click_events", reasonKey: "admin_data_retention_excluded_ad_raw" },
  { table: "feed_ad_events", reasonKey: "admin_data_retention_excluded_ad_raw" },
  /** 어드민 재감사 v2 §2-7 — insert 만 하는 기록 표 분류 (2026-12-04 · 시험 retention-policy-coverage.test.ts) */
  { table: "ad_sanction_events", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "admin_banner_change_logs", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "admin_notification_campaign_audit_logs", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "coupon_audit_events", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "delivery_ad_audit_logs", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "delivery_launch_settings_logs", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "exposure_policy_logs", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "gift_admin_events", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "messenger_contacts_admin_settings_logs", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "point_policy_logs", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "store_composition_policy_logs", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "store_fee_relief_logs", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "user_moderation_events", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "store_application_events", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "support_case_events", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "point_action_logs", reasonKey: "admin_data_retention_excluded_business_record" },
  { table: "point_expire_logs", reasonKey: "admin_data_retention_excluded_business_record" },
  { table: "point_reward_logs", reasonKey: "admin_data_retention_excluded_business_record" },
  { table: "gift_certificate_ownership_events", reasonKey: "admin_data_retention_excluded_business_record" },
  { table: "member_benefit_logs", reasonKey: "admin_data_retention_excluded_business_record" },
  { table: "store_order_events", reasonKey: "admin_data_retention_excluded_business_record" },
  { table: "store_payment_events", reasonKey: "admin_data_retention_excluded_business_record" },
  { table: "post_trade_status_logs", reasonKey: "admin_data_retention_excluded_business_record" },
  { table: "member_consent_events", reasonKey: "admin_data_retention_excluded_business_record" },
  { table: "reputation_logs", reasonKey: "admin_data_retention_excluded_business_record" },
  /** 2026-12-05 권장안 — 광고 신청 입금·처리 이력(돈 근거) */
  { table: "ad_logs", reasonKey: "admin_data_retention_excluded_business_record" },
  /** 2026-12-05 권장안 — 배달 운영 경보 처리·복구는 관리자 처리 기록, 모임 이벤트는 모임 관리 화면 「기록」 탭의 근거 */
  { table: "delivery_operation_alert_event_logs", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "delivery_operation_recovery_logs", reasonKey: "admin_data_retention_excluded_admin_audit" },
  { table: "moim_events", reasonKey: "admin_data_retention_excluded_admin_audit" },
];

/** 실제 삭제·이동 켜짐 — 공통 판정 `isEnvFlagOn` (trim 뒤 "1"·"true") */
export function isDataRetentionDeleteEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return isEnvFlagOn("DATA_RETENTION_DELETE_ENABLED", env);
}

const DAY_MS = 86_400_000;

export function dataRetentionCutoffIso(target: Pick<DataRetentionTarget, "days">, nowMs: number = Date.now()): string {
  return new Date(nowMs - target.days * DAY_MS).toISOString();
}

/** 실행 결과(감사 기록 `data_retention.run` after_json) — 화면이 읽는 모양 */
export type DataRetentionTableResult = {
  key: string;
  table: string;
  time_column: string;
  days: number;
  cutoff: string;
  /** 기한 지난 행 수 (못 셌으면 null) */
  eligible: number | null;
  deleted: number;
  /** 대상이 상한보다 많아 이번에 일부만 지웠음 */
  capped: boolean;
  error: string | null;
};

export type DataRetentionRunResult = {
  dry_run: boolean;
  delete_enabled: boolean;
  ran_at: string;
  batch_limit: number;
  tables: DataRetentionTableResult[];
};

export const DATA_RETENTION_AUDIT_ACTION = "data_retention.run";
export const DATA_RETENTION_AUDIT_TARGET_TYPE = "data_retention";
