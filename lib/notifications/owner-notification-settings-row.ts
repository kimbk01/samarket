/**
 * 사장님 알림 설정(`owner_notification_settings`) 칸·기본값·정규화 — 사장님 API(`/api/me/owner-notification-settings`)와
 * 관리자 읽기 전용 API(`/api/admin/stores/[id]/owner-notification-settings`, 어드민 감사 5단계)가 같은 규칙을 쓴다.
 */
export const OWNER_NOTIFICATION_SETTINGS_SELECT =
  "optional_push_enabled, optional_sound_enabled, quiet_hours_enabled, quiet_hours_start, quiet_hours_end";

export const OWNER_NOTIFICATION_SETTINGS_DEFAULTS = {
  optional_push_enabled: true,
  optional_sound_enabled: true,
  quiet_hours_enabled: false,
  quiet_hours_start: null as string | null,
  quiet_hours_end: null as string | null,
};

export type OwnerNotificationSettings = typeof OWNER_NOTIFICATION_SETTINGS_DEFAULTS;

export function trimOwnerNotificationTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** 저장 행 → 화면 값 (켜기 칸이 비어 있으면 기본 켜짐 · 시간 앞뒤 공백 제거). */
export function normalizeOwnerNotificationSettingsRow(
  row: Record<string, unknown> | null | undefined
): OwnerNotificationSettings {
  const d = OWNER_NOTIFICATION_SETTINGS_DEFAULTS;
  return {
    optional_push_enabled:
      row?.optional_push_enabled === undefined || row.optional_push_enabled === null
        ? d.optional_push_enabled
        : row.optional_push_enabled === true,
    optional_sound_enabled:
      row?.optional_sound_enabled === undefined || row.optional_sound_enabled === null
        ? d.optional_sound_enabled
        : row.optional_sound_enabled === true,
    quiet_hours_enabled: row?.quiet_hours_enabled === true,
    quiet_hours_start: trimOwnerNotificationTime(row?.quiet_hours_start),
    quiet_hours_end: trimOwnerNotificationTime(row?.quiet_hours_end),
  };
}
