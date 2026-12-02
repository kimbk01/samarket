/**
 * 관리자 피드 배너 오류 코드 → 문구 키 단일 정의 (D9 · Owner 「설계안대로 진행」 2026-11-30).
 * 관리자 배너 API(`/api/admin/feed-ads`)는 코드만 돌려주고, 화면이 이 함수로 표시 언어 문구를 고른다
 * (예전: 서버가 한국어 문장을 실어 영어 관리자에게도 한국어가 나왔다).
 */
import type { MessageKey } from "@/lib/i18n/messages";

const KEY_BY_CODE: Record<string, MessageKey> = {
  capacity_full: "admin_feed_err_capacity_full",
  capacity_check_failed: "admin_feed_err_capacity_check_failed",
  destination_required: "admin_feed_err_destination_required",
  destination_id_required: "admin_feed_err_destination_id_required",
  store_not_found: "admin_feed_err_store_not_found",
  store_lookup_failed: "admin_feed_err_store_lookup_failed",
  external_url_required: "admin_feed_err_external_url_required",
  https_required: "admin_feed_err_https_required",
  invalid_url: "admin_feed_err_invalid_url",
  invalid_url_scheme: "admin_feed_err_invalid_url_scheme",
  internal_path_required: "admin_feed_err_internal_path_required",
  internal_path_forbidden: "admin_feed_err_internal_path_forbidden",
  invalid_destination_type: "admin_feed_err_invalid_destination_type",
  campaign_ended: "admin_feed_err_campaign_ended",
  member_requested_creative_only: "admin_feed_err_member_requested_creative_only",
  invalid_period: "admin_feed_err_invalid_period",
  end_at_required: "admin_feed_err_end_at_required",
  community_creative_pair_required: "admin_feed_err_community_creative_pair_required",
  invalid_priority: "admin_feed_err_invalid_priority",
  status_changed: "admin_feed_err_status_changed",
  topic_not_targetable: "admin_feed_err_topic_not_targetable",
  not_found: "admin_feed_err_not_found",
  not_extendable: "admin_feed_err_not_extendable",
  invalid_end: "admin_feed_err_invalid_end",
  reason_required: "admin_feed_err_reason_required",
  days_out_of_range: "admin_feed_err_days_out_of_range",
  not_active: "admin_feed_err_not_active",
  not_paused: "admin_feed_err_not_paused",
  already_ended: "admin_feed_err_already_ended",
  fault_required: "admin_feed_err_fault_required",
  public_reason_too_long: "admin_feed_err_public_reason_too_long",
  service_unavailable: "admin_feed_err_service_unavailable",
  upload_failed: "admin_feed_err_upload_failed",
  storage_bucket_missing: "admin_feed_err_upload_failed",
  load_failed: "admin_feed_err_load_failed",
  save_failed: "admin_feed_err_save_failed",
  creative_required: "admin_feed_err_creative_required",
  category_required: "admin_feed_err_category_required",
  category_not_targetable: "admin_feed_err_category_not_targetable",
  category_check_failed: "admin_feed_err_category_check_failed",
};

/**
 * 2026-11-30: 피드 배너 정지·재개·종료·연장 실패 코드 — 광고 화면이 공용 오류표(`adminOperatorErrorMessage`) 대신
 * 이유가 보이는 문구로 바꾼다 (예전: 공용 표에 없어 「처리하지 못했습니다」만).
 */
export const FEED_AD_ADMIN_LIFECYCLE_ERROR_CODES: ReadonlySet<string> = new Set([
  "not_active",
  "not_paused",
  "already_ended",
  "public_reason_too_long",
  "not_extendable",
  "invalid_end",
  "days_out_of_range",
]);

/** 표에 없는 코드는 일반 문구 (원문 코드를 화면에 보이지 않는다) */
export function feedAdAdminErrorKey(code: string | null | undefined): MessageKey {
  return KEY_BY_CODE[String(code ?? "").trim()] ?? "admin_feed_err_generic";
}
