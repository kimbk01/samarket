/**
 * telRING 어드민 조치 오류 코드 → 안내 문구 키 (서버가 요청 언어 문구를 `message` 로 함께 내려 시트가 그대로 보인다).
 * Client-safe.
 */
import type { MessageKey } from "@/lib/i18n/messages";

export const TELRING_ADMIN_ERROR_MESSAGE_KEYS: Readonly<Record<string, MessageKey>> = {
  room_has_open_reports: "admin_telring_s2_delete_open_reports",
  room_delete_not_allowed: "admin_telring_err_delete_not_allowed",
  already_restricted: "admin_telring_err_already_restricted",
  cannot_kick_owner: "admin_telring_err_cannot_kick_owner",
  title_required: "admin_telring_err_title_required",
  content_required: "admin_telring_err_content_required",
  report_has_no_member: "admin_telring_err_report_no_member",
  not_group_room: "admin_telring_err_not_group_room",
  room_deleted: "admin_telring_err_room_deleted",
  report_has_no_message: "admin_telring_err_report_no_message",
  report_has_no_room: "admin_telring_err_report_no_room",
  sanctions_not_allowed: "admin_telring_err_sanctions_not_allowed",
  invalid_sanctions: "admin_telring_err_invalid_sanctions",
  invalid_period: "admin_telring_err_invalid_period",
  invalid_source_report: "admin_telring_err_invalid_source_report",
  bad_target: "admin_telring_err_bad_target",
  kick_failed: "admin_telring_err_kick_failed",
  messenger_migration_required: "admin_telring_err_migration_required",
  save_failed: "admin_telring_err_save_failed",
  restriction_not_found: "admin_telring_err_restriction_not_found",
};
