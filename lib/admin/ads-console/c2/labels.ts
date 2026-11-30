/**
 * 광고 어드민 C2 화면 문구 키 표 (설계 3절 용어 사전 · 카탈로그 `lib/i18n/catalog/ads-console-1201.ts`).
 * 값 → 키만 고른다 (문구는 카탈로그에만). 화면·서버 공용.
 */
import type { AdsLedgerKind } from "@/lib/admin/ads-control-plane/types";
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdPaymentType } from "@/lib/admin/ads-console/c2/payments-model";
import type { AdProductDomain, AdProductName, AdProductPayTiming } from "@/lib/admin/ads-console/c2/products-model";
import type { AdsNewKind, AdsNewStep } from "@/lib/admin/ads-console/c2/new-kinds";
import type { ApprovalAdvertiserClass } from "@/lib/admin/ads-console/c2/approval-rows";

export const C2_KIND_LABEL: Record<AdsLedgerKind, MessageKey> = {
  trade_promotion: "ads_console_c2_kind_promotion",
  community_promotion: "ads_console_c2_kind_promotion",
  feed_member: "ads_console_c2_kind_feed_banner",
  feed_admin: "ads_console_c2_kind_feed_banner",
  feed_event: "ads_console_c2_kind_event_banner",
  event_hero: "ads_console_c2_kind_event_banner",
  delivery_banner: "ads_console_c2_kind_dipick_banner",
  delivery_sponsored: "ads_console_c2_kind_dipick_sponsored",
  popup_admin: "ads_console_c2_kind_popup",
  popup_owner: "ads_console_c2_kind_popup",
  ptr: "ads_console_c2_kind_ptr",
  my_banner: "ads_console_c2_kind_my_banner",
  intro: "ads_console_c2_kind_intro",
};

export function c2KindLabelKey(kind: string): MessageKey {
  return (C2_KIND_LABEL as Record<string, MessageKey>)[kind] ?? "ads_console_c2_kind_unknown";
}

export const C2_ADVERTISER_CLASS_LABEL: Record<ApprovalAdvertiserClass, MessageKey> = {
  member: "ads_console_c2_adv_member",
  store: "ads_console_c2_adv_store",
  operator: "ads_console_c2_adv_operator",
};

/** 원장 도메인(trade·community·delivery·platform·mypage) → 설계 도메인 이름 */
export function c2LedgerDomainLabelKey(domain: string): MessageKey {
  if (domain === "trade") return "ads_console_c2_domain_trade";
  if (domain === "community") return "ads_console_c2_domain_community";
  if (domain === "delivery") return "ads_console_c2_domain_delivery";
  return "ads_console_c2_domain_common";
}

export const C2_PRODUCT_DOMAIN_LABEL: Record<AdProductDomain, MessageKey> = {
  trade: "ads_console_c2_domain_trade",
  community: "ads_console_c2_domain_community",
  delivery: "ads_console_c2_domain_delivery",
  common: "ads_console_c2_domain_common",
};

export const C2_PAY_TYPE_LABEL: Record<AdPaymentType, MessageKey> = {
  deduct: "ads_console_c2_pay_type_deduct",
  hold: "ads_console_c2_pay_type_hold",
  hold_release: "ads_console_c2_pay_type_hold_release",
  refund: "ads_console_c2_pay_type_refund",
  partial_refund: "ads_console_c2_pay_type_partial_refund",
  paid_extend: "ads_console_c2_pay_type_paid_extend",
};

export const C2_PRODUCT_NAME_LABEL: Record<AdProductName, MessageKey> = {
  promotion: "ads_console_c2_kind_promotion",
  feed_banner: "ads_console_c2_kind_feed_banner",
  feed_banner_all: "ads_console_c2_product_feed_banner_all",
  feed_banner_topic: "ads_console_c2_product_feed_banner_topic",
  dipick_banner: "ads_console_c2_kind_dipick_banner",
  dipick_sponsored: "ads_console_c2_kind_dipick_sponsored",
  popup: "ads_console_c2_product_store_popup",
  partner: "ads_console_c2_product_partner",
};

export const C2_PAY_TIMING_LABEL: Record<AdProductPayTiming, MessageKey> = {
  instant: "ads_console_c2_timing_instant",
  on_approval: "ads_console_c2_timing_on_approval",
  on_submit: "ads_console_c2_timing_on_submit",
  monthly: "ads_console_c2_timing_monthly",
};

export const C2_NEW_KIND_LABEL: Record<AdsNewKind, { title: MessageKey; body: MessageKey }> = {
  feed_community: { title: "ads_console_c2_new_feed_community", body: "ads_console_c2_new_feed_community_body" },
  feed_trade: { title: "ads_console_c2_new_feed_trade", body: "ads_console_c2_new_feed_trade_body" },
  delivery_banner: { title: "ads_console_c2_kind_dipick_banner", body: "ads_console_c2_new_delivery_banner_body" },
  popup: { title: "ads_console_c2_kind_popup", body: "ads_console_c2_new_popup_body" },
  ptr: { title: "ads_console_c2_kind_ptr", body: "ads_console_c2_new_ptr_body" },
  event_banner: { title: "ads_console_c2_kind_event_banner", body: "ads_console_c2_new_event_banner_body" },
  my_banner: { title: "ads_console_c2_kind_my_banner", body: "ads_console_c2_new_my_banner_body" },
  intro: { title: "ads_console_c2_kind_intro", body: "ads_console_c2_new_intro_body" },
  home_banner: { title: "ads_console_c2_kind_home_banner", body: "ads_console_c2_new_home_banner_body" },
};

export const C2_NEW_STEP_LABEL: Record<AdsNewStep, MessageKey> = {
  placement: "ads_console_c2_step_placement",
  creative: "ads_console_c2_step_creative",
  link: "ads_console_c2_step_link",
  period: "ads_console_c2_step_period",
  publish: "ads_console_c2_step_publish",
};
