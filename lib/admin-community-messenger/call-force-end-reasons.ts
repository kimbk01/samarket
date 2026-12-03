import { translate, type MessageKey } from "@/lib/i18n/messages";

/**
 * 통화 강제 종료 사유 — `label` 은 감사 기록(after_json.reasonLabel)에 남는 한국어 값 그대로(카탈로그 ko 값).
 * 화면 문구는 `labelKey` 로 언어별 표시 (회원 묶음 `admin-member-shared.ts` 키라 모듈 로드 시점에도 등록되어 있다).
 */
const reason = <C extends string>(code: C, labelKey: MessageKey) =>
  ({ code, labelKey, label: translate("ko", labelKey) }) as const;

export const COMMUNITY_MESSENGER_CALL_FORCE_END_REASONS = [
  reason("policy_violation", "admin_cm_force_end_reason_policy_violation"),
  reason("abuse_report", "admin_cm_force_end_reason_abuse_report"),
  reason("spam_or_ad", "admin_cm_force_end_reason_spam_or_ad"),
  reason("safety_risk", "admin_cm_force_end_reason_safety_risk"),
  reason("user_request", "admin_cm_force_end_reason_user_request"),
  reason("other", "admin_cm_force_end_reason_other"),
] as const;

export type CommunityMessengerCallForceEndReasonCode =
  (typeof COMMUNITY_MESSENGER_CALL_FORCE_END_REASONS)[number]["code"];

export function isCommunityMessengerCallForceEndReasonCode(
  value: unknown
): value is CommunityMessengerCallForceEndReasonCode {
  return COMMUNITY_MESSENGER_CALL_FORCE_END_REASONS.some((item) => item.code === value);
}

export function getCommunityMessengerCallForceEndReasonLabel(value: unknown): string {
  return COMMUNITY_MESSENGER_CALL_FORCE_END_REASONS.find((item) => item.code === value)?.label ?? translate("ko", "admin_cm_force_end_reason_unknown");
}
