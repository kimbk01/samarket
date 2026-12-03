/**
 * 어드민 감사 6단계 — 마켓·배달 광고 범위판 문구 (G11 · 설계 `admin-full-audit-2026-12-03.md` §5-6 · §1-3).
 * ko·en 동시 (`docs/i18n-ssot.md`).
 */
export const copyAdminAdsScopeS6Messages = {
  ko: {
    admin_ads_scope_lock_trade: "마켓으로 고정된 화면입니다. 다른 서비스로 바꿀 수 없습니다.",
    admin_ads_scope_lock_delivery: "배달로 고정된 화면입니다. 다른 서비스로 바꿀 수 없습니다.",
    admin_ads_scope_list_desc_trade: "마켓에 걸린 광고를 한 목록으로 봅니다. 행을 누르면 광고 상세로 갑니다.",
    admin_ads_scope_list_desc_delivery: "배달에 걸린 광고를 한 목록으로 봅니다. 행을 누르면 광고 상세로 갑니다.",
    admin_ads_scope_charges_notice_trade: "마켓에서 시작한 충전 신청만 보입니다. 그 밖의 신청은 광고·이벤트 › 충전 승인에서 처리해 주세요.",
    admin_menu_trade_section_ad_promo: "광고·홍보",
    admin_menu_delivery_ads_scope_list: "배달 광고",
  },
  en: {
    admin_ads_scope_lock_trade: "Locked to Market. You can't switch to other services here.",
    admin_ads_scope_lock_delivery: "Locked to Delivery. You can't switch to other services here.",
    admin_ads_scope_list_desc_trade: "All ads placed in Market in one list. Tap a row to open the ad.",
    admin_ads_scope_list_desc_delivery: "All ads placed in Delivery in one list. Tap a row to open the ad.",
    admin_ads_scope_charges_notice_trade: "Only top-ups started in Market show here. Handle others in Ads & events › Top-up approvals.",
    admin_menu_trade_section_ad_promo: "Ads & promotion",
    admin_menu_delivery_ads_scope_list: "Delivery ads",
  },
} as const;
