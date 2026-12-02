import type { MessageKey } from "@/lib/i18n/messages";
import { isAdminOperatorSentence } from "@/lib/admin/operator-ux/operator-labels";

const KNOWN_CODES: Record<string, MessageKey> = {
  rpc_missing: "admin_store_points_rpc_missing",
  table_missing: "admin_points_charge_err_table_missing",
  point_charge_rpc_missing: "admin_points_charge_err_rpc_missing",
  not_found_or_already_processed: "admin_api_err_not_found_or_processed",
  already_processed: "admin_api_err_already_processed",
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
};

type TranslateFn = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** 관리자 API `error` 코드 → `t()` 메시지 (snake_case key 화면 노출 금지) */
export function resolveAdminApiErrorMessage(
  codeOrMessage: string | null | undefined,
  t: TranslateFn,
  fallbackKey: MessageKey = "common_error"
): string {
  const raw = (codeOrMessage ?? "").trim();
  if (!raw) return t(fallbackKey);
  const key = KNOWN_CODES[raw];
  if (key) return t(key);
  // 운영자용 한글 문장만 그대로 — 코드·DB/런타임 원문은 화면에 보이지 않는다 (오류 맵 · 재설계 R3).
  if (isAdminOperatorSentence(raw)) return raw;
  return t(fallbackKey);
}
