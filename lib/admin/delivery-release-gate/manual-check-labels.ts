/**
 * 배달 출시 점검 · 수동 체크 이름 (감사 v3 5절 · Owner 결정 6 = A안, 2026-12-02).
 * DB `delivery_release_gate_manual_checks.label`(한국어 1칸·개발 표기)은 그대로 두고, 화면은 고정 PK `key` 로 카탈로그 키를 읽는다
 * (한국어·영어 지원 · 서버 한국어 문구 금지 SSOT). 모르는 key 는 DB label 로 대신한다.
 * 폐지된 흐름(주문별 지급 없음 — store-commission-cash-settlement-ssot)은 목록·판정에서 뺀다.
 */
import type { MessageKey } from "@/lib/i18n/message-key";

export const DELIVERY_RELEASE_GATE_MANUAL_CHECK_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  e2e_buyer_owner_rider_admin: "admin_delivery_gate_manual_e2e_buyer_owner_rider_admin",
  pod_signed_url_expiry: "admin_delivery_gate_manual_pod_signed_url_expiry",
  ws_buyer_no_proof_media: "admin_delivery_gate_manual_ws_buyer_no_proof_media",
  ws_owner_no_proof_media: "admin_delivery_gate_manual_ws_owner_no_proof_media",
  refund_then_settlement_held: "admin_delivery_gate_manual_refund_then_settlement_held",
};

/** 폐지된 수동 체크 — API 응답·화면·전체 판정에서 뺀다 (DB 행은 그대로) */
export const DELIVERY_RELEASE_GATE_RETIRED_MANUAL_CHECKS: ReadonlySet<string> = new Set(["settlement_paid_flow"]);

export function isRetiredDeliveryReleaseGateManualCheck(key: string): boolean {
  return DELIVERY_RELEASE_GATE_RETIRED_MANUAL_CHECKS.has(key);
}

/** 수동 체크 이름 — 카탈로그 키가 있으면 그 문구, 없으면 DB label */
export function deliveryReleaseGateManualCheckLabel(
  key: string,
  dbLabel: string,
  t: (k: MessageKey) => string
): string {
  const k = DELIVERY_RELEASE_GATE_MANUAL_CHECK_LABEL_KEYS[key];
  return k ? t(k) : dbLabel;
}
