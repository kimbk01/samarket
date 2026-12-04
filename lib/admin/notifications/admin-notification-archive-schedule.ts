/**
 * 어드민 재감사 v2 §2-10 — 관리자 알림 90일 보관 이동은 하루 1회.
 * `/api/cron/admin-notification-delivery` 는 5분마다(`*\/5 * * * *`) 돈다 → UTC 20:00~20:04 시작 실행 1번만(= 04:00 PHT).
 * 판정은 시작 시각으로(대기열 작업이 길어져도 그날 실행을 건너뛰지 않게 — 고객 문의 자동 종료와 같은 방식).
 */
export const ADMIN_NOTIFICATION_ARCHIVE_UTC_HOUR = 20;
/** 한 번에 옮기는 최대 행 수 — DB 함수 `admin_notifications_archive_expired(p_days, p_limit)` 상한(5000) 안 */
export const ADMIN_NOTIFICATION_ARCHIVE_LIMIT = 1000;
export const ADMIN_NOTIFICATION_ARCHIVE_AUDIT_ACTION = "admin_notifications.archive";

export function shouldRunAdminNotificationArchive(now: Date): boolean {
  return now.getUTCHours() === ADMIN_NOTIFICATION_ARCHIVE_UTC_HOUR && now.getUTCMinutes() < 5;
}
