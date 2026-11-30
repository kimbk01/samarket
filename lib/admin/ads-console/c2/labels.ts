/**
 * 광고 어드민 C2 화면 문구 키 표 (설계 3절 용어 사전 · 카탈로그 `lib/i18n/catalog/ads-console-1201.ts`).
 * 값 → 키만 고른다 (문구는 카탈로그에만). 화면·서버 공용.
 */
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdPaymentType } from "@/lib/admin/ads-console/c2/payments-model";
import type { AdProductName, AdProductPayTiming } from "@/lib/admin/ads-console/c2/products-model";
import type { AdsNewKind, AdsNewStep } from "@/lib/admin/ads-console/c2/new-kinds";
import { isAdsConsoleKind } from "@/lib/admin/ads-console/types";
import { ADS_CONSOLE_KIND_GROUP } from "@/lib/admin/ads-console/kinds";
import { adsConsoleGroupKey } from "@/lib/admin/ads-console/display";

/** 원장 종류 → 종류 이름 키 (전체 광고·상세와 같은 키 `ads_console_group_*` · 모르는 종류 = 「광고」) */
export function c2KindLabelKey(kind: string): MessageKey {
  return isAdsConsoleKind(kind) ? adsConsoleGroupKey(ADS_CONSOLE_KIND_GROUP[kind]) : "ads_console_c2_kind_unknown";
}

export const C2_PAY_TYPE_LABEL: Record<AdPaymentType, MessageKey> = {
  deduct: "ads_console_c2_pay_type_deduct",
  hold: "ads_console_c2_pay_type_hold",
  hold_release: "ads_console_c2_pay_type_hold_release",
  refund: "ads_console_c2_pay_type_refund",
  partial_refund: "ads_console_c2_pay_type_partial_refund",
  paid_extend: "ads_console_c2_pay_type_paid_extend",
};

export const C2_PRODUCT_NAME_LABEL: Record<AdProductName, MessageKey> = {
  promotion: "ads_console_group_promotion",
  feed_banner: "ads_console_group_feed_banner",
  feed_banner_all: "ads_console_c2_product_feed_banner_all",
  feed_banner_topic: "ads_console_c2_product_feed_banner_topic",
  dipick_banner: "ads_console_group_dipick_banner",
  dipick_sponsored: "ads_console_group_dipick_sponsored",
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
  delivery_banner: { title: "ads_console_group_dipick_banner", body: "ads_console_c2_new_delivery_banner_body" },
  popup: { title: "ads_console_group_popup", body: "ads_console_c2_new_popup_body" },
  ptr: { title: "ads_console_group_ptr", body: "ads_console_c2_new_ptr_body" },
  event_banner: { title: "ads_console_group_event_banner", body: "ads_console_c2_new_event_banner_body" },
  my_banner: { title: "ads_console_group_my_banner", body: "ads_console_c2_new_my_banner_body" },
  intro: { title: "ads_console_group_intro", body: "ads_console_c2_new_intro_body" },
  home_banner: { title: "ads_console_group_home_banner", body: "ads_console_c2_new_home_banner_body" },
};

export const C2_NEW_STEP_LABEL: Record<AdsNewStep, MessageKey> = {
  placement: "ads_console_c2_step_placement",
  creative: "ads_console_c2_step_creative",
  link: "ads_console_c2_step_link",
  period: "ads_console_c2_step_period",
  publish: "ads_console_c2_step_publish",
};
