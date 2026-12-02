/**
 * 어드민 감면 화면 오류 코드 → 문구 키 (최종 감사 T-8 · E-5).
 * 감면 판정 코드는 계약(`feeReliefErrorKey`) 그대로, 서버·연결 코드는 각자 문구, 모르는 값은 「처리하지 못했습니다」
 * — 예전처럼 「잘못된 입력」 으로 바꾸지 않는다.
 */
import type { MessageKey } from "@/lib/i18n/messages";
import { feeReliefErrorKey } from "@/lib/stores/fee-relief/fee-relief-contract";

const TRANSPORT_ERROR_KEYS: Record<string, MessageKey> = {
  server_error: "admin_dfa_relief_err_server",
  supabase_unconfigured: "admin_dfa_relief_err_server",
  load_failed: "admin_dfa_relief_err_load_failed",
  summary_failed: "admin_dfa_relief_err_load_failed",
  invalid_period: "admin_dfa_relief_err_invalid_period",
  network: "admin_dfa_relief_err_network",
  network_error: "admin_dfa_relief_err_network",
};

export function adminFeeReliefErrorKey(code: unknown): MessageKey {
  const c = String(code ?? "");
  const relief = feeReliefErrorKey(c === "super_admin_only" ? "forbidden" : c);
  if (relief) return relief;
  return TRANSPORT_ERROR_KEYS[c] ?? "admin_dfa_relief_err_failed";
}
