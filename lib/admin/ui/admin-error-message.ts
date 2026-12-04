/**
 * 어드민 오류 코드 → 문구 키 — 단일 정의 (어드민 재감사 v2 §4-9·§6-13 · Owner 「전체 승인」 2026-12-04).
 *
 * - 서버: `adminErrorResponse(code, status, cause)`(`lib/admin/admin-error-response.ts`)가 응답 `errorKey` 를 여기서 정한다.
 * - 화면: `adminErrorMessage(...)` 로 문구를 만든다. 서버 `error`·`message`·예외 문장은 **그대로 보이지 않는다**.
 * - 고르는 순서: 이 표 → 공통 표(`COMMON_API_ERROR_CODE_MAP`) → 상태 번호 → 일반 실패 문구.
 * - 이 파일은 서버·화면 공용이다 — `next/server`·서버 전용 모듈을 import 하지 않는다.
 */
import type { MessageKey } from "@/lib/i18n/messages";
import { COMMON_API_ERROR_CODE_MAP } from "@/lib/http/common-api-error-code-map";
import { apiStatusFallbackKey, isApiErrorCode, pickApiErrorCode } from "@/lib/i18n/api-error-text";
import { PLATFORM_EVENT_ERROR_KEYS } from "@/lib/platform-events/admin-error-keys";

/** 표에 없는 코드·원문·빈 값 → 일반 실패 문구 */
export const ADMIN_ERROR_GENERIC_KEY: MessageKey = "admin_operator_ux_could_not_complete_the_action";


export const ADMIN_ERROR_CODE_KEYS: Readonly<Record<string, MessageKey>> = {
  // 서버 내부 실패 — `adminErrorResponse` 가 원문 대신 보내는 코드
  load_failed: "admin_err_load_failed",
  save_failed: "admin_err_save_failed",
  update_failed: "admin_err_save_failed",
  create_failed: "admin_err_save_failed",
  delete_failed: "admin_err_delete_failed",
  upload_failed: "admin_err_upload_failed",
  action_failed: "admin_action_failed",
  request_failed: ADMIN_ERROR_GENERIC_KEY,
  network_error: "admin_network_error_please_try_again",
  auth_load_failed: "admin_err_auth_load_failed",
  // 관리자 API 공통 업무 코드 (옛 `admin-api-error-i18n.ts` 표를 옮김)
  rpc_missing: "admin_store_points_rpc_missing",
  table_missing: "admin_points_charge_err_table_missing",
  point_charge_rpc_missing: "admin_points_charge_err_rpc_missing",
  not_found_or_already_processed: "admin_api_err_not_found_or_processed",
  already_processed: "admin_api_err_already_processed",
  reason_required: "admin_api_err_reason_required",
  approve_failed: "admin_api_err_approve_failed",
  not_found: "admin_api_err_not_found",
  missing_id: "common_error",
  missing_store_id: "common_error",
  forbidden: "admin_api_err_forbidden",
  supabase_unconfigured: "common_content_unavailable",
  invalid_json: "common_error",
  unauthorized: "common_login_required",
  insufficient_balance: "admin_api_err_insufficient_balance",
  amount_not_whole_php: "admin_api_err_amount_not_whole_php",
  store_not_found: "admin_api_err_store_not_found",
  snapshot_invalid: "admin_api_err_snapshot_invalid",
  payout_reference_required: "admin_api_err_payout_reference_required",
  // 정보 공유 5단계 B — 범위판에서 범위 밖 건 (403)
  out_of_scope: "admin_info_share_scope_m_err_out_of_scope",
  // 정보 공유 5단계 D7 — `community` 키로 게시하려는데 정보 공유 노출 설정이 아직 없음 (403)
  scope_distribution_required: "admin_info_share_scope_event_distribution_required",
  ...PLATFORM_EVENT_ERROR_KEYS,
};

/** 코드 → 키 (이 표 → 공통 표). 둘 다 없으면 null */
export function adminErrorCodeKey(code: string | null | undefined): MessageKey | null {
  const c = String(code ?? "").trim();
  if (!isApiErrorCode(c)) return null;
  if (Object.prototype.hasOwnProperty.call(ADMIN_ERROR_CODE_KEYS, c)) return ADMIN_ERROR_CODE_KEYS[c]!;
  if (Object.prototype.hasOwnProperty.call(COMMON_API_ERROR_CODE_MAP, c)) return COMMON_API_ERROR_CODE_MAP[c]!;
  return null;
}

/** 서버 응답 `errorKey` — 표에 없으면 일반 실패 문구 키 */
export function adminErrorKey(code: string | null | undefined): MessageKey {
  return adminErrorCodeKey(code) ?? ADMIN_ERROR_GENERIC_KEY;
}

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/**
 * 화면 오류 문구. `code` 를 이미 꺼냈으면 code, 아니면 응답 `json`(`error`·`code` 칸) 과 `status` 로 고른다.
 * 원문(DB 문장·예외 「Failed to fetch」·`request_failed_500`)은 어떤 경우에도 그대로 돌려주지 않는다.
 */
export function adminErrorMessage(
  input: { code?: string | null; json?: unknown; status?: number | null; fallbackKey?: MessageKey; vars?: Record<string, string | number> },
  t: Translate
): string {
  const code = isApiErrorCode(input.code) ? input.code.trim() : pickApiErrorCode(input.json);
  const key = code ? adminErrorCodeKey(code) : null;
  if (key) return t(key, input.vars);
  const statusKey = apiStatusFallbackKey(input.status);
  if (statusKey) return t(statusKey);
  return t(input.fallbackKey ?? ADMIN_ERROR_GENERIC_KEY);
}
