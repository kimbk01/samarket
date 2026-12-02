/**
 * 어드민 마켓 재감사 v2 구현 문구 — 묶음 A (2026-12-02 Owner 「구현 승인」).
 * 설계 docs/audit/admin-trade-market-audit-2026-12-02.md. Spread into runtime MESSAGES + MessageKey only.
 * 묶음 A = 메뉴(§5-2) · 마켓 대시보드(D-1·D-2·D-4·D-5·D-6 · §5-3 공통 관리 — 마켓분) · 거래 신고 탭(R-1·R-2·R-3).
 */
import { DIBAY_SERVICE_BRAND as B } from "../../brand/dibay-service-brand";
import { DIBAY_SERVICE_BRAND_KO as BK } from "../brand-display-ko";

export const adminTradeMarketV2AMessages = {
  ko: {
    admin_trade_v2_a_dash_reports_split: "거래글 {post} · 회원 {user}",
    admin_trade_v2_a_audit_act_showcase_create: "샘플 상품 추가",
    admin_trade_v2_a_audit_act_showcase_update: "샘플 상품 수정",
    admin_trade_v2_a_audit_act_showcase_delete: "샘플 상품 삭제",
    admin_trade_v2_a_audit_target_showcase: "샘플 상품",
    admin_trade_v2_a_placeholder: "-",
    // §5-2 메뉴 새 묶음 이름은 회원 묶음에도 실려 `admin-member-shared.ts`(admin_menu_trade_section_goods·deals)에 둔다

    // 거래 신고 (R-1 · R-2 · R-3)
    admin_trade_v2_a_reports_desc: `${BK.MARKET} 신고만 보입니다(거래글·거래 회원·거래 채팅). 다른 영역 신고는 전체 신고함에서 처리합니다.`,
    admin_trade_v2_a_reports_scope_aria: "신고 대상",
    admin_trade_v2_a_reports_scope_post: "거래글",
    admin_trade_v2_a_reports_scope_user: "회원",
    admin_trade_v2_a_reports_scope_chat: "거래 채팅",
    admin_trade_v2_a_reports_st_rejected: "반려",

    // 마켓 대시보드 — 처리 대기 (D-1 · D-4)
    admin_trade_v2_a_dash_disputes: "분쟁 거래",
    admin_trade_v2_a_dash_withdrawn_visible: "탈퇴 회원 노출 글",
    admin_trade_v2_a_dash_open_reports: "처리할 거래 신고",
    admin_trade_v2_a_dash_open_reports_hint: `${BK.MARKET} 범위만`,
    admin_trade_v2_a_dash_open_appeals: "답변 대기 이의신청",

    // 마켓 대시보드 — 거래글 (D-2 · D-6)
    admin_trade_v2_a_dash_posts_section: "거래글 ({n})",
    admin_trade_v2_a_dash_app_selling: "앱 노출 판매중",
    admin_trade_v2_a_dash_app_sold: "앱 노출 판매완료",
    admin_trade_v2_a_dash_app_sold_hint: "{days}일 지난 {n}건은 앱 목록 밖",
    admin_trade_v2_a_dash_owner_hidden_deleted: "판매자 숨김 · 삭제",
    admin_trade_v2_a_dash_owner_overlap_hint: "삭제 {n}건은 관리자 삭제와 겹침",
    admin_trade_v2_a_dash_inactive_topic: "비활성 주제 글",

    // 마켓 대시보드 — 거래 (판매자 ↔ 구매자)
    admin_trade_v2_a_dash_deals_section: "거래 (판매자 ↔ 구매자)",
    admin_trade_v2_a_dash_deal_completed: "완료 (구매자 확정)",
    admin_trade_v2_a_dash_deal_dispute: "분쟁",
    admin_trade_v2_a_dash_sold_no_buyer: "구매자 없는 판매완료",
    admin_trade_v2_a_dash_deal_new_chats: "새 거래 채팅 (선택 기간)",

    // §5-3 공통 관리 — 마켓분
    admin_trade_v2_a_common_title: `공통 관리 — ${BK.MARKET}분`,
    admin_trade_v2_a_common_th_item: "항목",
    admin_trade_v2_a_common_th_count: `${BK.MARKET} 숫자`,
    admin_trade_v2_a_common_th_open: "여는 곳",
    admin_trade_v2_a_common_promo: "상위노출 진행 · 승인 대기",
    admin_trade_v2_a_common_promo_points: "상위노출 포인트 사용 · 환급 (선택 기간)",
    admin_trade_v2_a_common_charges: "포인트 충전 승인",
    admin_trade_v2_a_common_charges_shared: "공용",
    admin_trade_v2_a_common_inbox: "전체 신고함 · 고객센터",
    admin_trade_v2_a_common_payment: "거래 대금 환불 · 정산",
    admin_trade_v2_a_common_payment_note: "해당 없음 — 회원끼리 직접 결제. 대금 다툼은 「분쟁 거래」로 처리",
    admin_trade_v2_a_common_open: "열기",
    admin_trade_v2_a_common_used: "사용",
    admin_trade_v2_a_common_refunded: "환급",
    admin_trade_v2_a_common_reports: "신고함",
    admin_trade_v2_a_common_support: "고객센터",
    admin_trade_v2_a_common_from_ads: `광고·배너 › 전체 광고 (${BK.MARKET} 거름)`,
    admin_trade_v2_a_common_from_charges: "광고·배너 › 충전 승인",
    admin_trade_v2_a_common_from_points: `${BK.MARKET} › 포인트`,
  },
  en: {
    admin_trade_v2_a_dash_reports_split: "Posts {post} · Members {user}",
    admin_trade_v2_a_audit_act_showcase_create: "Sample item added",
    admin_trade_v2_a_audit_act_showcase_update: "Sample item edited",
    admin_trade_v2_a_audit_act_showcase_delete: "Sample item deleted",
    admin_trade_v2_a_audit_target_showcase: "Sample items",
    admin_trade_v2_a_placeholder: "-",

    admin_trade_v2_a_reports_desc: `Only ${B.MARKET} reports (listings, members, trade chats). Other reports are in All reports.`,
    admin_trade_v2_a_reports_scope_aria: "Report target",
    admin_trade_v2_a_reports_scope_post: "Listings",
    admin_trade_v2_a_reports_scope_user: "Members",
    admin_trade_v2_a_reports_scope_chat: "Trade chats",
    admin_trade_v2_a_reports_st_rejected: "Rejected",

    admin_trade_v2_a_dash_disputes: "Disputed trades",
    admin_trade_v2_a_dash_withdrawn_visible: "Shown posts by deleted members",
    admin_trade_v2_a_dash_open_reports: "Open trade reports",
    admin_trade_v2_a_dash_open_reports_hint: `${B.MARKET} only`,
    admin_trade_v2_a_dash_open_appeals: "Appeals awaiting reply",

    admin_trade_v2_a_dash_posts_section: "Listings ({n})",
    admin_trade_v2_a_dash_app_selling: "Selling, shown in app",
    admin_trade_v2_a_dash_app_sold: "Sold, shown in app",
    admin_trade_v2_a_dash_app_sold_hint: "{n} sold over {days} days ago are not in the app list",
    admin_trade_v2_a_dash_owner_hidden_deleted: "Hidden · deleted by seller",
    admin_trade_v2_a_dash_owner_overlap_hint: "{n} deleted are also deleted by admin",
    admin_trade_v2_a_dash_inactive_topic: "Posts in inactive subjects",

    admin_trade_v2_a_dash_deals_section: "Trades (seller ↔ buyer)",
    admin_trade_v2_a_dash_deal_completed: "Completed (buyer confirmed)",
    admin_trade_v2_a_dash_deal_dispute: "Disputes",
    admin_trade_v2_a_dash_sold_no_buyer: "Sold without a buyer",
    admin_trade_v2_a_dash_deal_new_chats: "New trade chats (period)",

    admin_trade_v2_a_common_title: `Shared tools — ${B.MARKET}`,
    admin_trade_v2_a_common_th_item: "Item",
    admin_trade_v2_a_common_th_count: `${B.MARKET} count`,
    admin_trade_v2_a_common_th_open: "Open in",
    admin_trade_v2_a_common_promo: "Top listing live · awaiting approval",
    admin_trade_v2_a_common_promo_points: "Top listing points used · refunded (period)",
    admin_trade_v2_a_common_charges: "Point top-up approval",
    admin_trade_v2_a_common_charges_shared: "Shared",
    admin_trade_v2_a_common_inbox: "All reports · Help center",
    admin_trade_v2_a_common_payment: "Trade payment refunds · settlement",
    admin_trade_v2_a_common_payment_note: "Not used — members pay each other directly. Payment disputes go to Disputed trades.",
    admin_trade_v2_a_common_open: "Open",
    admin_trade_v2_a_common_used: "Used",
    admin_trade_v2_a_common_refunded: "Refunds",
    admin_trade_v2_a_common_reports: "Reports",
    admin_trade_v2_a_common_support: "Help center",
    admin_trade_v2_a_common_from_ads: `Ads & banners › All ads (${B.MARKET})`,
    admin_trade_v2_a_common_from_charges: "Ads & banners › Top-up approval",
    admin_trade_v2_a_common_from_points: `${B.MARKET} › Points`,
  },
} as const;
