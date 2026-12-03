/**
 * 매장 작업 기록 이름 — audit action `store.<action>` → 운영자 문구 (DEF-19).
 * 클라이언트 안전 (매장 허브 이력 탭·요약 카드 공용).
 */

import { translate, type MessageKey } from "@/lib/i18n/messages";

/** 언어 SSOT B4 — 불리언 언어 값으로 카탈로그 문구를 고른다(원래 `ko ? "…" : "…"` 와 같은 결과). */
function tx(ko: unknown, key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(ko ? "ko" : "en", key, vars);
}

/** DEF-19 — 작업 기록 이름 (audit action `store.<action>` → 운영자 문구). */
const AUDIT_ACTION_LABELS: Record<string, MessageKey> = {
  start_review: "admin_s7sb_audit_start_review",
  mark_under_review: "admin_s7sb_audit_start_review",
  approve_store: "admin_s7sb_audit_approve_store",
  reject_store: "admin_s7sb_audit_reject_store",
  request_revision: "admin_s7sb_audit_request_revision",
  suspend_store: "admin_s7sb_audit_suspend_store",
  resume_store: "admin_s7sb_audit_resume_store",
  approve_sales: "admin_s7sb_audit_approve_sales",
  reject_sales: "admin_s7sb_audit_reject_sales",
  suspend_sales: "admin_s7sb_audit_suspend_sales",
  set_store_visible: "admin_s7sb_audit_set_store_visible",
  set_owner_identity_editable: "admin_s7sb_audit_set_owner_identity_editable",
  set_admin_memo: "admin_s7sb_audit_set_admin_memo",
  set_store_name: "admin_s7sb_audit_set_store_name",
  set_store_taxonomy: "admin_s7sb_audit_set_store_taxonomy",
  set_store_contact: "admin_s7sb_audit_set_store_contact",
  set_store_location: "admin_s7sb_audit_set_store_location",
  set_business_hours: "admin_s7sb_audit_set_business_hours",
  set_delivery_flags: "admin_s7sb_audit_set_delivery_flags",
  set_delivery_radius: "admin_s7sb_audit_set_delivery_radius",
  set_store_delivery_distance: "admin_s7sb_audit_set_store_delivery_distance",
  owner_resubmit: "admin_s7sb_audit_owner_resubmit",
  admin_operational_notice: "admin_s7sb_audit_admin_operational_notice",
  suspend_sales_member_sanction: "admin_s7sb_audit_suspend_sales_member_sanction",
  "delivery_service_areas.replace": "admin_s7sb_audit_delivery_service_areas_replace",
};

/**
 * T-3 (DIPICK 최종 감사) — 운영·코드에서 쓰는 나머지 기록 종류. 문구는 카탈로그 키로만.
 * 운영 실측: `store.sample.*` 6종·`store.set_store_kind`·`store.delivery_menus`.
 */
const AUDIT_ACTION_LABEL_KEYS: Record<string, MessageKey> = {
  reopen_application: "admin_dfb_audit_reopen_application",
  confirm_core_info_reverified: "admin_dfb_audit_core_info_reverified",
  set_store_featured: "admin_dfb_audit_set_store_featured",
  set_launch_free_until: "admin_dfb_audit_set_launch_free_until",
  sample_delete: "admin_dfb_audit_sample_delete",
  sample_delete_batch: "admin_dfb_audit_sample_delete",
  delivery_menus: "admin_dfb_audit_delivery_menus",
  set_store_kind: "admin_dfb_audit_set_store_kind",
  owner_update: "admin_dfb_audit_owner_update",
  admin_sample_update: "admin_dfb_audit_sample_profile_update",
  delivery_service_areas_replace: "admin_dfb_audit_service_area_changed",
  "bulk.set_store_visible": "admin_dfb_audit_bulk_visible",
  "bulk.set_open": "admin_dfb_audit_bulk_open",
  "bulk.set_business_hours": "admin_dfb_audit_bulk_business_hours",
  "bulk.set_delivery_radius": "admin_dfb_audit_bulk_delivery_radius",
  "bulk.set_featured": "admin_dfb_audit_bulk_featured",
  "sample.create": "admin_dfb_audit_sample_create",
  "sample.product_create": "admin_dfb_audit_sample_product_create",
  "sample.image_upload": "admin_dfb_audit_sample_image_upload",
  "sample.menu_section_create": "admin_dfb_audit_sample_menu_section_create",
  "sample.profile_update": "admin_dfb_audit_sample_profile_update",
  "sample.bulk_show": "admin_dfb_audit_sample_bulk_show",
  "sample.operations_update": "admin_dfb_audit_sample_operations_update",
  "admin_sample_catalog.product_create": "admin_dfb_audit_sample_product_create",
  "admin_sample_catalog.product_update": "admin_dfb_audit_sample_product_update",
  "admin_sample_catalog.image_upload": "admin_dfb_audit_sample_image_upload",
  "admin_sample_catalog.menu_section_create": "admin_dfb_audit_sample_menu_section_create",
  "admin_sample_catalog.menu_section_reorder": "admin_dfb_audit_sample_menu_section_reorder",
  "admin_sample_catalog.menu_section_update": "admin_dfb_audit_sample_menu_section_update",
  "admin_sample_catalog.menu_section_delete": "admin_dfb_audit_sample_menu_section_delete",
  // 어드민 감사 5단계 A 묶음 (G1·G2·G3)
  set_store_media: "admin_s5a_audit_set_store_media",
  banner_hide: "admin_s5a_audit_banner_hide",
  banner_show: "admin_s5a_audit_banner_show",
  banner_delete: "admin_s5a_audit_banner_delete",
  notice_hide: "admin_s5a_audit_notice_hide",
  notice_show: "admin_s5a_audit_notice_show",
  notice_delete: "admin_s5a_audit_notice_delete",
  inquiry_close: "admin_s5a_audit_inquiry_close",
  inquiry_admin_answer: "admin_s5a_audit_inquiry_admin_answer",
};

/** 모르는 기록 종류는 뜻을 바꾸지 않고 「기타 기록」 (예전 「매장 정보 변경」 은 실제와 다른 뜻이었다). */
export function mapAuditAction(action: string, ko: boolean): string {
  const key = action.trim().replace(/^store\./, "");
  const hit = AUDIT_ACTION_LABELS[key];
  if (hit) return tx(ko, hit);
  const msgKey = AUDIT_ACTION_LABEL_KEYS[key];
  if (msgKey) return tx(ko, msgKey);
  return tx(ko, "admin_dfb_audit_other_record");
}
