/**
 * 정보 공유 어드민 5단계 문구 (L) — 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-4 D1 · §5-3 S14 · 시안 §4-1.
 * ko·en 동시 (`docs/i18n-ssot.md`).
 */
export const copyAdminInfoShareScopeLMessages = {
  ko: {
    // D1 광고 조치 범위 검사 (서버 403 out_of_scope)
    // S14 대시보드 「지금 앱에 떠 있는 것」
    admin_info_share_live_title: "지금 앱에 떠 있는 것",
    admin_info_share_live_hint: "누르면 그 화면이 열립니다",
    admin_info_share_live_col_spot: "앱 자리",
    admin_info_share_live_col_live: "노출 중",
    admin_info_share_live_row_notices: "공지",
    admin_info_share_live_row_pinned: "고정 글",
    admin_info_share_live_row_promotion: "정보 공유 상위노출",
    admin_info_share_live_row_feed_banner: "피드 배너",
    admin_info_share_live_row_popup: "팝업",
    admin_info_share_live_row_ptr: "당겨서 새로고침 광고",
    admin_info_share_live_row_event_banner: "이벤트 배너",
    admin_info_share_live_link_notices: "공지·고정",
    admin_info_share_live_link_ads_list: "광고 목록",
    admin_info_share_live_link_placements: "광고 › 자리·순서",
    admin_info_share_live_global_note: "팝업·당겨서 새로고침 광고는 라운지·모임에만 뜨는 것만 셉니다. 모든 화면에 뜨는(전체 노출) 광고는 공통 광고라 넣지 않아요",
  },
  en: {
    admin_info_share_live_title: "Live in the app now",
    admin_info_share_live_hint: "Tap a row to open it",
    admin_info_share_live_col_spot: "Spot",
    admin_info_share_live_col_live: "Live",
    admin_info_share_live_row_notices: "Notices",
    admin_info_share_live_row_pinned: "Pinned posts",
    admin_info_share_live_row_promotion: "Info Share top exposure",
    admin_info_share_live_row_feed_banner: "Feed banners",
    admin_info_share_live_row_popup: "Pop-ups",
    admin_info_share_live_row_ptr: "Pull-to-refresh ads",
    admin_info_share_live_row_event_banner: "Event banners",
    admin_info_share_live_link_notices: "Notices & pins",
    admin_info_share_live_link_ads_list: "Ads list",
    admin_info_share_live_link_placements: "Ads › Spots & order",
    admin_info_share_live_global_note: "Pop-ups and pull-to-refresh ads count only if shown just in Lounge or Groups. Ads shown on every screen are shared ads and aren't counted.",
  },
} as const;
