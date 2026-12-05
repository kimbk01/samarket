/**
 * 광고 폼 화면 보조 (설계 plan-v4 §6-3 · §6-5) — 칸 이름 키 · 그림 규격 · 미리보기 비율. 순수 (화면·시험 공용).
 */
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdsFormField, AdsFormKind, AdsFormLinkType, AdsFormProblem } from "@/lib/admin/ads-console/new-kinds";
import {
  FEED_AD_SINGLE_IMAGE_SPEC,
  INTRO_IMAGE_SPEC,
  MY_BANNER_IMAGE_SPEC,
  PTR_SINGLE_IMAGE_SPEC,
  type SingleImageSpec,
  type SingleImageUploadPath,
} from "@/components/ads/creative-upload/single-image-safe-band-model";
import { PTR_BAND_SPECS } from "@/lib/platform-popup/ptr-reveal-contract";
import { HOME_BANNER_IMAGE_PX, type HomeBannerRatio } from "@/lib/home/home-layout-contract";
import type { PlacementImageSpec } from "@/lib/admin/ads-console/placements/placement-registry";

export const ADS_FORM_FIELD_LABEL: Readonly<Record<AdsFormField, MessageKey>> = {
  name: "ads_v4_b_f_name",
  image: "ads_v4_b_f_image",
  logo: "ads_v4_b_f_logo",
  link: "ads_v4_b_f_link",
  period: "ads_v4_b_f_period",
  order: "ads_v4_b_f_order",
  topic: "ads_v4_b_f_topic",
  category: "ads_v4_b_f_category",
  dipickCategory: "ads_v4_b_f_dipick_category",
  headline: "ads_v4_b_f_headline",
  surfaces: "ads_v4_b_f_surfaces",
  popupText: "ads_v4_b_f_popup_text",
  frequency: "ads_v4_b_f_frequency",
  required: "ads_v4_b_f_required",
  audience: "ads_v4_b_f_audience",
  introKind: "ads_v4_b_f_intro_kind",
  locale: "ads_v4_b_f_intro_locale",
  adLabel: "ads_v4_b_f_intro_ad_label",
  background: "ads_v4_b_f_background",
  seconds: "ads_v4_b_f_seconds",
  ratio: "ads_v4_b_f_ratio",
  copy: "ads_v4_b_f_copy",
  event: "ads_v4_b_f_event",
  eventPlacement: "ads_v4_b_f_event_placement",
};

/** 이벤트 배너 위치 (앱 `loadActiveEventHeroBanners` 의 두 자리) */
export const ADS_FORM_EVENT_PLACEMENTS = ["TRADE_HOME", "COMMUNITY_HOME"] as const;

export const ADS_FORM_EVENT_PLACEMENT_LABEL: Readonly<Record<(typeof ADS_FORM_EVENT_PLACEMENTS)[number], MessageKey>> = {
  TRADE_HOME: "ads_v4_b_event_place_TRADE_HOME",
  COMMUNITY_HOME: "ads_v4_b_event_place_COMMUNITY_HOME",
};

export const ADS_FORM_LINK_LABEL: Readonly<Record<AdsFormLinkType, MessageKey>> = {
  none: "ads_v4_b_link_none",
  community_post: "ads_v4_b_link_community_post",
  trade_listing: "ads_v4_b_link_trade_listing",
  store: "ads_v4_b_link_store",
  internal_page: "ads_v4_b_link_internal_page",
  external_url: "ads_v4_b_link_external_url",
};

export const ADS_FORM_PROBLEM_LABEL: Readonly<Record<AdsFormProblem, MessageKey>> = {
  name_required: "ads_v4_b_p_name_required",
  image_required: "ads_v4_b_p_image_required",
  logo_required: "ads_v4_b_p_logo_required",
  link_invalid: "ads_v4_b_p_link_invalid",
  text_too_long: "ads_v4_b_p_text_too_long",
  audience_invalid: "ads_v4_b_p_audience_invalid",
  link_required: "ads_v4_b_p_link_required",
  end_required: "ads_v4_b_p_end_required",
  start_required: "ads_v4_b_p_start_required",
  period_order: "ads_v4_b_p_period_order",
  topic_required: "ads_v4_b_p_topic_required",
  category_required: "ads_v4_b_p_category_required",
  event_required: "ads_v4_b_p_event_required",
  surfaces_required: "ads_v4_b_p_surfaces_required",
  seconds_range: "ads_v4_b_p_seconds_range",
  color_invalid: "ads_v4_b_p_color_invalid",
  store_required: "ads_v4_b_p_store_required",
};

/** 팝업·당김 화면 고르기 (전체 = 앱 홈·정보공유·마켓·DIPICK·내정보 · 사장님 화면·어드민은 따로) */
export const ADS_FORM_SURFACES = ["GLOBAL", "HOME", "COMMUNITY", "MOIM", "TRADE", "DELIVERY", "TELRING", "MYPAGE", "DELIVERY_OWNER", "ADMIN"] as const;
// 광고 감사 2026-12-01: 「닫기만」(숨김 없음)도 서버·앱이 지원 — 예전에는 칩이 없어 그 값으로 저장된 광고는 아무 칩도 선택되지 않았다
export const ADS_FORM_FREQUENCIES = ["once_per_session", "once_per_day", "once_campaign", "close_only"] as const;

export type AdsFormImageSetup = { spec: SingleImageSpec; uploadPath: SingleImageUploadPath };

/**
 * 폼 종류 → 그림 부품 규격 (D 의 `SingleImageWithSafeBand`).
 * 정보공유 피드·당김 = D 의 규격 그대로 · 그 밖 = 자리 목록(C) 규격 · 비율 없는 자리(인트로·내정보 배너) = D 의 비율 자유 규격.
 */
export function adsFormImageSetup(
  kind: AdsFormKind,
  spotImage: PlacementImageSpec | null | undefined,
  homeRatio?: HomeBannerRatio
): AdsFormImageSetup {
  if (kind === "feed_community") return { spec: FEED_AD_SINGLE_IMAGE_SPEC, uploadPath: "feed-ad" };
  if (kind === "ptr") return { spec: PTR_SINGLE_IMAGE_SPEC, uploadPath: "ptr" };
  if (kind === "home_banner" && homeRatio) {
    const px = HOME_BANNER_IMAGE_PX[homeRatio];
    const [w, h] = homeRatio.split(":").map(Number) as [number, number];
    return { spec: { ratio: [w, h], minWidth: px.minW, minHeight: px.minH }, uploadPath: "generic" };
  }
  if (spotImage && spotImage.kind === "image" && spotImage.ratio) {
    return {
      spec: {
        ratio: [spotImage.ratio[0], spotImage.ratio[1]],
        minWidth: spotImage.minWidth ?? 0,
        minHeight: spotImage.minHeight ?? 0,
      },
      uploadPath: "generic",
    };
  }
  // 비율이 정해지지 않은 자리 = D 의 규격 (인트로 긴 변 1080 이상 · 내정보 배너 폭 640 이상, 비율 자유)
  if (kind === "intro") return { spec: INTRO_IMAGE_SPEC, uploadPath: "generic" };
  return { spec: MY_BANNER_IMAGE_SPEC, uploadPath: "generic" };
}

export const PTR_LOGO_SPEC: SingleImageSpec = {
  ratio: [PTR_BAND_SPECS.logo.aspectW, PTR_BAND_SPECS.logo.aspectH],
  minWidth: PTR_BAND_SPECS.logo.minSourceWidth,
  minHeight: PTR_BAND_SPECS.logo.minSourceHeight,
};

/** 미리보기를 D 의 부품이 그리는 종류 (정보공유 피드 · 당김) — 그 밖은 폼의 기기 미리보기 */
export function adsFormOwnPreview(kind: AdsFormKind): boolean {
  return kind !== "feed_community" && kind !== "feed_member" && kind !== "ptr";
}
