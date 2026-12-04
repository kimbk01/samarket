/**
 * 이벤트 편집기 입력 검사 코드 → 문구 키 — 단일 정의 (재감사 v2 §6-13 · 2026-12-04).
 * 회원 화면 묶음에도 실리는 `admin-validation.ts` 가 쓰므로 어드민 오류 표(`lib/admin/ui/admin-error-message.ts`)와 분리해 둔다.
 * 키는 회원 묶음 `lib/i18n/catalog/admin-member-shared.ts` 에 있다.
 */
import type { MessageKey } from "@/lib/i18n/messages";

export const PLATFORM_EVENT_ERROR_KEYS = {
  title_required: "admin_platform_event_err_title_required",
  cta_missing: "admin_platform_event_err_cta_missing",
  event_detail_loop_forbidden: "admin_platform_event_err_event_detail_loop_forbidden",
  destination_id_required: "admin_platform_event_err_destination_id_required",
  external_url_required: "admin_platform_event_err_external_url_required",
  internal_path_required: "admin_platform_event_err_internal_path_required",
  internal_path_forbidden: "admin_platform_event_err_internal_path_forbidden",
  invalid_internal_path: "admin_platform_event_err_invalid_internal_path",
  invalid_url: "admin_platform_event_err_invalid_url",
  invalid_url_scheme: "admin_platform_event_err_invalid_url_scheme",
  https_required: "admin_platform_event_err_https_required",
  destination_empty: "admin_platform_event_err_destination_id_required",
  thumbnail_url_invalid: "admin_platform_event_err_thumbnail_url_invalid",
  sort_order_invalid: "admin_platform_event_err_sort_order_invalid",
  is_pinned_invalid: "admin_platform_event_err_is_pinned_invalid",
  category_too_long: "admin_platform_event_err_category_too_long",
  schedule_range_invalid: "admin_platform_event_err_schedule_range_invalid",
  starts_at_invalid: "admin_platform_event_err_starts_at_invalid",
  ends_at_invalid: "admin_platform_event_err_ends_at_invalid",
} as const satisfies Record<string, MessageKey>;
