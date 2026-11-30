/** PRODUCT CUT 2 — Placement preview UI copy */
import { DIBAY_SERVICE_BRAND as B } from "../../brand/dibay-service-brand";

export const deliveryAdsPlacementPreviewMessages = {
  ko: {
    delivery_ads_preview_aria: "광고 고객 화면 미리보기",
    delivery_ads_preview_owner_kicker: "미리보기",
    delivery_ads_preview_admin_kicker: "고객 화면 미리보기",
    delivery_ads_preview_owner_note:
      "고객에게 보이는 화면을 확인하세요. 미리보기이며 현재 노출 상태를 의미하지 않습니다.",
    delivery_ads_preview_admin_note: "이 미리보기는 광고 이벤트를 기록하지 않습니다.",
    delivery_ads_preview_not_live: "미리보기 · 실제 노출 아님",
    delivery_ads_preview_surface_disabled: "현재 이 지면의 광고 노출이 꺼져 있습니다.",
    delivery_ads_preview_store_ineligible: "현재 이 매장은 광고 노출 조건을 충족하지 않습니다.",
    delivery_ads_preview_store_missing: "미리보기에 필요한 매장 정보를 불러올 수 없습니다.",
    delivery_ads_preview_banner_missing:
      "아직 배너 이미지가 없습니다. 이미지를 등록하면 이 위치에서 미리볼 수 있습니다.",
    delivery_ads_preview_detail_unavailable: "현재 사용할 수 없는 지면입니다.",
    delivery_ads_preview_inventory_unsupported: "이 광고 상품과 지면도 미리보기를 지원하지 않습니다.",
    delivery_ads_preview_taxonomy: "적용 업종",
    delivery_ads_preview_store_sponsored_explain:
      "매장 홍보 광고는 기존 매장 카드와 같은 형태로 표시되며 '광고' 표시가 추가됩니다.",
    delivery_ads_preview_banner_explain: "DIPICK 배너는 선택한 지면의 배너 영역에 표시됩니다.",
    delivery_ads_preview_home_rest_explain:
      `${B.DIPICK} 홈의 일반 매장 목록(나머지 매장) 사이에 표시됩니다.`,
    delivery_ads_preview_search_position:
      "검색 결과 요약 아래, 유기 매장 결과 목록 바로 위에 표시됩니다.",
    delivery_ads_preview_search_relevance:
      "광고 매장이 검색 결과 조건에 포함되는 경우 노출 대상이 됩니다.",
    delivery_ads_preview_search_shell_title: "검색",
    delivery_ads_preview_search_shell_summary: "검색 결과",
    delivery_ads_preview_search_organic_stores: "매장 결과",
    delivery_ads_preview_home_hero_shell: `${B.DIPICK} 배너 · 홈 상단 영역`,
    delivery_ads_preview_ad_here: "광고가 여기에 표시됩니다",
    delivery_ads_preview_cta: "버튼",
    delivery_ads_preview_cta_target: "연결",
    delivery_ads_preview_interval_label: "간격",
    delivery_ads_preview_section_title: "고객에게 이렇게 보여요",
    delivery_ads_preview_detail_section_title: "노출 미리보기",
    delivery_ads_policy_slot_preview_title: "지면 삽입 규칙 미리보기",
    delivery_ads_policy_slot_preview_aria: "광고 지면 슬롯 규칙 미리보기",
    delivery_ads_policy_slot_organic: "일반 매장",
    delivery_ads_policy_slot_ad: "광고 자리",
    delivery_ads_policy_slot_summary:
      "일반 매장 {interval}개마다 광고 자리 · 최대 {max}개 (표시용 슬롯 규칙)",
  },
  en: {
    delivery_ads_preview_aria: "Customer ad placement preview",
    delivery_ads_preview_owner_kicker: "Preview",
    delivery_ads_preview_admin_kicker: "Customer preview",
    delivery_ads_preview_owner_note:
      "Check how customers will see this ad. This is a preview and does not mean it is live.",
    delivery_ads_preview_admin_note: "This preview does not record ad events.",
    delivery_ads_preview_not_live: "Preview · not live exposure",
    delivery_ads_preview_surface_disabled: "Ad exposure is currently off for this placement.",
    delivery_ads_preview_store_ineligible: "This store does not currently meet ad exposure eligibility.",
    delivery_ads_preview_store_missing: "Store data needed for preview could not be loaded.",
    delivery_ads_preview_banner_missing:
      "No banner image yet. Upload an image to preview it in this placement.",
    delivery_ads_preview_detail_unavailable: "This placement is not available yet.",
    delivery_ads_preview_inventory_unsupported:
      "Preview is not supported for this product and placement.",
    delivery_ads_preview_taxonomy: "Category scope",
    delivery_ads_preview_store_sponsored_explain:
      "Store sponsored ads use the same store card layout with an Ad label.",
    delivery_ads_preview_banner_explain: "DIPICK banners appear in the selected banner placement.",
    delivery_ads_preview_home_rest_explain:
      `Shown between organic stores in the ${B.DIPICK} home rest store list.`,
    delivery_ads_preview_search_position:
      "Shown below the result summary and directly above organic store results.",
    delivery_ads_preview_search_relevance:
      "Eligible when the advertised store is included in the search result set.",
    delivery_ads_preview_search_shell_title: "Search",
    delivery_ads_preview_search_shell_summary: "Search results",
    delivery_ads_preview_search_organic_stores: "Store results",
    delivery_ads_preview_home_hero_shell: `${B.DIPICK} home · top banner area`,
    delivery_ads_preview_ad_here: "Ad appears here",
    delivery_ads_preview_cta: "Button",
    delivery_ads_preview_cta_target: "Destination",
    delivery_ads_preview_interval_label: "Interval",
    delivery_ads_preview_section_title: "How customers will see it",
    delivery_ads_preview_detail_section_title: "Placement preview",
    delivery_ads_policy_slot_preview_title: "Placement slot rule preview",
    delivery_ads_policy_slot_preview_aria: "Ad placement slot rule preview",
    delivery_ads_policy_slot_organic: "Organic store",
    delivery_ads_policy_slot_ad: "Ad slot",
    delivery_ads_policy_slot_summary:
      "Ad slot every {interval} organic stores · max {max} (rule visual only)",
  },
} as const;
