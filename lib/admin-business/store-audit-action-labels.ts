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
const AUDIT_ACTION_LABELS: Record<string, [string, string]> = {
  start_review: ["심사 시작", "Review started"],
  mark_under_review: ["심사 시작", "Review started"],
  approve_store: ["입점 승인", "Store approved"],
  reject_store: ["입점 반려", "Store rejected"],
  request_revision: ["보완 요청", "Changes requested"],
  suspend_store: ["운영 중지", "Store suspended"],
  resume_store: ["운영 재개", "Store resumed"],
  approve_sales: ["판매 승인", "Sales approved"],
  reject_sales: ["판매 반려", "Sales rejected"],
  suspend_sales: ["판매 중지", "Sales suspended"],
  set_store_visible: ["노출 변경", "Visibility changed"],
  set_owner_identity_editable: ["매장명 수정 권한 변경", "Name edit permission changed"],
  set_admin_memo: ["관리자 메모 저장", "Admin memo saved"],
  set_store_name: ["매장명 변경", "Store name changed"],
  set_store_taxonomy: ["업종 변경", "Category changed"],
  set_store_contact: ["연락처 변경", "Contact changed"],
  set_store_location: ["위치 변경", "Location changed"],
  set_business_hours: ["영업시간 변경", "Business hours changed"],
  set_delivery_flags: ["영업·배달 설정 변경", "Open/delivery settings changed"],
  set_delivery_radius: ["배달 반경 변경", "Delivery radius changed"],
  set_store_delivery_distance: ["배달 반경·거리 정책 변경", "Delivery radius/distance policy changed"],
  owner_resubmit: ["사장님 보완 재제출", "Owner resubmitted"],
  admin_operational_notice: ["사장님에게 알림 보내기", "Notice sent to owner"],
  suspend_sales_member_sanction: ["회원 제재로 판매 중지", "Sales suspended (member sanction)"],
  "delivery_service_areas.replace": ["서비스 지역 변경", "Service area changed"],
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
  if (hit) return ko ? hit[0] : hit[1];
  const msgKey = AUDIT_ACTION_LABEL_KEYS[key];
  if (msgKey) return tx(ko, msgKey);
  return tx(ko, "admin_dfb_audit_other_record");
}
