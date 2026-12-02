/**
 * 상품권 처리 기록(`gift_admin_events`) 표시 문구 키 (플랫폼 감사 v3 §3-4 — 원문 이벤트 코드 대신 쉬운 말).
 * 기록을 쓰는 곳: `app/api/admin/gift-certificates/products/**` · 상품권 운영 조치 RPC(정지·재개·유효기간).
 */
import type { MessageKey } from "@/lib/i18n/messages";

const EVENT_LABEL: Record<string, MessageKey> = {
  APPLICATION_APPROVED_DRAFT_PRODUCT: "gift_ops_event_application_approved",
  PRODUCT_CREATED_ACTIVE: "gift_ops_event_product_created_active",
  PRODUCT_CREATED_DRAFT: "gift_ops_event_product_created_draft",
  PRODUCT_UPDATED: "gift_ops_event_product_updated",
  PRODUCT_ACTIVATED: "gift_ops_event_product_activated",
  PRODUCT_PAUSED: "gift_ops_event_product_paused",
  PRODUCT_ARCHIVED: "gift_ops_event_product_archived",
  PRODUCT_UNARCHIVED: "gift_ops_event_product_unarchived",
  PRODUCT_MALL_HIDDEN: "gift_ops_event_product_mall_hidden",
  PRODUCT_MALL_SHOWN: "gift_ops_event_product_mall_shown",
  PRODUCT_EXPIRY_POLICY_UPDATED: "gift_ops_event_product_expiry_updated",
  PRODUCT_DELETED: "gift_ops_event_product_deleted",
  INSTANCE_SUSPENDED: "gift_ops_event_instance_suspended",
  INSTANCE_RESUMED: "gift_ops_event_instance_resumed",
  INSTANCE_VALIDITY_ADJUSTED: "gift_ops_event_instance_validity_adjusted",
};

const TARGET_LABEL: Record<string, MessageKey> = {
  product: "gift_ops_audit_target_product",
  instance: "gift_ops_audit_target_instance",
  application: "gift_ops_audit_target_application",
  cash_out: "gift_ops_audit_target_cash_out",
  conversion: "gift_ops_audit_target_conversion",
  recovery: "gift_ops_audit_target_recovery",
  redemption: "gift_ops_audit_target_redemption",
  system: "gift_ops_audit_target_system",
};

export function adminGiftAuditEventMessageKey(eventType: string | null | undefined): MessageKey {
  return EVENT_LABEL[String(eventType ?? "").trim().toUpperCase()] ?? "gift_ops_event_other";
}

export function adminGiftAuditTargetMessageKey(entityType: string | null | undefined): MessageKey {
  return TARGET_LABEL[String(entityType ?? "").trim().toLowerCase()] ?? "gift_ops_audit_target_system";
}

/** 사용 원장 수익 상태(pending·recognized·reversed) → 문구 키 */
export function giftRecognitionStateKey(state: string | null | undefined): MessageKey {
  const v = String(state ?? "").trim().toLowerCase();
  if (v === "recognized") return "gift_ops_state_recognized";
  if (v === "reversed") return "gift_ops_state_reversed";
  return "gift_ops_state_pending";
}
