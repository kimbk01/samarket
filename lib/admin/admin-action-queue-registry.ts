/**
 * ADMIN ACTION QUEUE REGISTRY — single contract per workload category.
 *
 * Bell total · Action Queue cards (CP Overview / Action Center / order-notifications) ·
 * sidebar badges · permission scoping are DERIVED from this table. Do not re-list
 * categories, hrefs, or "is it in the total" anywhere else.
 *
 * Ownership rule (dedupe): every source row belongs to exactly one category.
 *   - 신고 표 × 대상 종류 → 칸 = 신고 대상 등록부 `lib/admin/reports/report-target-registry.ts` (재감사 v2 §3).
 *     거래글·댓글 → `reports` · 회원 → `trade_user_reports` · 거래 채팅(reports 채팅 대상 + 옛 chat_reports) → `trade_chat_reports` ·
 *     피드 광고 → `feed_ad_reports` · 메신저 → `messenger_actionable` · 모임 → `moim_reports`.
 *
 * Total rule: includeInTotal = nextActor === "admin" && active category.
 * Owner/system workload (e.g. store_inquiry_open — owner answers) stays observable
 * as a count but never inflates the Admin Bell.
 *
 * Permission rule: requiredPermission mirrors the permission the category's admin
 * list/mutation API enforces (requireAdminPermission). null = any active admin.
 *
 * Landing rule (재감사 v2 §3): 숫자를 누르면 가는 곳 = `listHref`(종·처리 대기 카드) · `ADMIN_QUEUE_BADGE_LANDINGS`(사이드바 배지 메뉴).
 * 사이드바 배지 메뉴의 주소는 `adminQueueBadgeLandingHref(menuKey)` 로 만든다(메뉴 파일에 손으로 적지 않음).
 * 도착 화면의 목록 거름 = 숫자 정의 — `lib/admin/metrics/__tests__/dashboard-link-filter-contract.test.ts` 가 끝까지 따라가 대조한다.
 */
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import { DELIVERY_AD_ADMIN_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";
import type { MessageKey } from "@/lib/i18n/message-key";

export type AdminActionQueueCategory =
  | "store_charges"
  | "cash_charges"
  | "user_charges"
  | "feed_ad_requests"
  | "delivery_ad_ops"
  | "trade_promo_pending"
  | "reports"
  | "trade_user_reports"
  | "store_reports"
  | "delivery_alerts"
  | "member_inquiry_open"
  | "support_actionable"
  | "store_inquiry_open"
  | "platform_inquiry_open"
  | "community_reports"
  | "store_applications"
  | "orders_attention"
  | "settlements_actionable"
  | "coin_withdrawals"
  | "platform_popup_pending"
  | "event_owner_requests"
  | "partner_pending"
  | "messenger_actionable"
  | "moim_reports"
  | "trade_chat_reports"
  | "feed_ad_reports"
  | "operator_popup_pending"
  | "gift_payout_pending"
  | "platform_coupon_payable";

export type AdminActionQueuePriority = "P0_CRITICAL" | "P1_ACTION_REQUIRED" | "P2_INFORMATIONAL" | "P3_SILENT";

export type AdminActionQueueRtPolicy = "RT_REQUIRED" | "RT_OPTIONAL" | "POLL_SUFFICIENT";

/** Who must act next on rows in this category. */
export type AdminActionQueueNextActor = "admin" | "owner" | "system";

/** Lifecycle of the category itself (legacy categories are kept for observability only). */
export type AdminActionQueueLifecycle = "active" | "legacy_archive";

export type AdminActionQueueCategoryDef = {
  key: AdminActionQueueCategory;
  /** Source table(s) — ownership documentation; one row → one category. */
  sources: readonly string[];
  nextActor: AdminActionQueueNextActor;
  lifecycle: AdminActionQueueLifecycle;
  priority: AdminActionQueuePriority;
  rt: AdminActionQueueRtPolicy;
  soundEligible: boolean;
  requiredPermission: AdminPermissionKey | null;
  /**
   * 병합 전 재감사 5 — 처리(승인·지급·반려) API 가드 키가 화면 열람 키(`requiredPermission`)와 다를 때만.
   * 숫자·종·소리 = 화면을 열고 **처리도 할 수 있는** 관리자에게만 (`adminQueueCategoryPermitted`).
   * 돈 처리 칸은 `ADMIN_MONEY_PERMISSION_KEY`(재무) — 서버 `requireAdminMoneyAction` 과 같은 키.
   */
  processPermission?: AdminPermissionKey;
  /** Admin list that shows exactly the rows counted (null = no admin surface). */
  listHref: string | null;
  /** Sidebar menu keys whose badge includes this category's count. */
  sidebarMenuKeys: readonly string[];
  /** 줄 문구 = 카탈로그 키 `admin_queue_<key>_title|_domain|_cta` (i18n SSOT — 언어별 짝 금지, 감사 v3 6-1) */
  titleKey: MessageKey;
  domainKey: MessageKey;
  /** null = 보관 카테고리(목록 화면 없음) */
  ctaKey: MessageKey | null;
  /** 「전체 처리 대기함」 묶음 (시스템·플랫폼 운영 감사 v2 · Owner 2026-12-01). */
  group: AdminActionQueueGroup;
};

/** 「전체 처리 대기함」 묶음 — 화면 순서도 이 배열 순서. */
export const ADMIN_ACTION_QUEUE_GROUPS = [
  "finance",
  "reports",
  "ads",
  "stores",
  "delivery",
  "support",
] as const;
export type AdminActionQueueGroup = (typeof ADMIN_ACTION_QUEUE_GROUPS)[number];

export const ADMIN_ACTION_QUEUE_REGISTRY: readonly AdminActionQueueCategoryDef[] = [
  {
    key: "delivery_alerts",
    sources: ["delivery_operation_alert_events"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P0_CRITICAL",
    rt: "RT_REQUIRED",
    soundEligible: true,
    requiredPermission: null,
    listHref: "/admin/delivery-alerts",
    sidebarMenuKeys: ["delivery-operation-alerts"],
    titleKey: "admin_queue_delivery_alerts_title",
    domainKey: "admin_queue_delivery_alerts_domain",
    ctaKey: "admin_queue_delivery_alerts_cta",
    group: "delivery",
  },
  {
    key: "orders_attention",
    sources: ["store_orders"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P0_CRITICAL",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: "business",
    listHref: "/admin/store-orders?queue=admin_attention&period=last_7_days",
    sidebarMenuKeys: ["delivery-orders-action-queue"],
    /** Operational exceptions only — cancel/refund requests are the store owner's decision (3단계). */
    titleKey: "admin_queue_orders_attention_title",
    domainKey: "admin_queue_orders_attention_domain",
    ctaKey: "admin_queue_orders_attention_cta",
    group: "delivery",
  },
  {
    key: "settlements_actionable",
    /** 매장 직접 결제 모델 — 관리자 할 일은 취소·환불 주문 수수료 검토뿐 (지급 큐 없음). */
    sources: ["store_sale_fee_obligations"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: "business",
    // 「환불 검토」 탭 (탭 기본 거름 = review_required · 재무 처리 대기 「수수료 검토」와 같은 곳)
    listHref: "/admin/store-settlements?tab=review",
    sidebarMenuKeys: ["store-settlements-admin"],
    titleKey: "admin_queue_settlements_actionable_title",
    domainKey: "admin_queue_settlements_actionable_domain",
    ctaKey: "admin_queue_settlements_actionable_cta",
    group: "finance",
  },
  {
    key: "cash_charges",
    sources: ["business_cash_charge_requests"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "RT_REQUIRED",
    soundEligible: true,
    // 목록 조회 API(business-cash-charges GET) = business 그대로. 처리(승인·반려)는 finance — 화면 버튼이 판정(어드민 감사 2단계 PM1)
    requiredPermission: "business",
    processPermission: "finance" /* 병합 전 재감사 5: 처리 = requireAdminMoneyAction */,
    listHref: DELIVERY_AD_ADMIN_ROUTES.cashCharges,
    // 감사 3단계 DB8: 숫자는 목록 메뉴(충전 승인)에만 — 재무 현황(/admin/finance)은 목록이 아니다
    sidebarMenuKeys: ["ads-authority-charge-inquiry"],
    titleKey: "admin_queue_cash_charges_title",
    domainKey: "admin_queue_cash_charges_domain",
    ctaKey: "admin_queue_cash_charges_cta",
    group: "finance",
  },
  {
    key: "user_charges",
    sources: ["point_charge_requests"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "RT_REQUIRED",
    soundEligible: true,
    requiredPermission: "point",
    processPermission: "finance" /* 병합 전 재감사 5: 처리 = requireAdminMoneyAction */,
    // 광고 설계 v4 7-18 (2026-12-01): 포인트 충전 처리 = 광고·배너 › 충전 승인 한 곳.
    // 감사 3단계 DB2: 옛 주소(/admin/point-charges)는 `status=open` 을 버리므로 충전 승인 「처리 대기」(pending·waiting_confirm·on_hold)로 바로 연다
    listHref: "/admin/advertising/charges?charge=point&status=open",
    // 감사 3단계 DB8: 숫자는 목록 메뉴(충전 승인)에만
    sidebarMenuKeys: ["ads-authority-charge-inquiry"],
    titleKey: "admin_queue_user_charges_title",
    domainKey: "admin_queue_user_charges_domain",
    ctaKey: "admin_queue_user_charges_cta",
    group: "finance",
  },
  {
    key: "coin_withdrawals",
    sources: ["coin_withdrawal_requests"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: "business",
    processPermission: "finance" /* 병합 전 재감사 5: 처리 = requireAdminMoneyAction */,
    listHref: "/admin/finance/withdrawals?status=REQUESTED",
    sidebarMenuKeys: ["finance-withdrawals"],
    titleKey: "admin_queue_coin_withdrawals_title",
    domainKey: "admin_queue_coin_withdrawals_domain",
    ctaKey: "admin_queue_coin_withdrawals_cta",
    group: "finance",
  },
  {
    key: "reports",
    sources: ["reports"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "RT_REQUIRED",
    soundEligible: true,
    requiredPermission: "reports",
    listHref: "/admin/reports?domain=trade",
    // 감사 3단계 DB10: 전체 신고함(/admin/reports)은 신고 행 원장 — 거래 신고 행 + 커뮤니티 묶음을 섞은 숫자를 달지 않는다
    sidebarMenuKeys: ["reports-posts"],
    titleKey: "admin_queue_reports_title",
    domainKey: "admin_queue_reports_domain",
    ctaKey: "admin_queue_reports_cta",
    group: "reports",
  },
  {
    // 감사 3단계 재감사: 거래 회원 신고 = 거래 신고 화면 「회원」 탭 (reports 칸은 거래글 탭만 센다)
    key: "trade_user_reports",
    sources: ["reports"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "RT_REQUIRED",
    soundEligible: true,
    // Owner 결정 O-2 유지(2026-12-04 「전체 승인」): 거래 신고 화면·API(requireTradeAdmin)는 관리자 전원 → 숫자도 관리자 전원
    requiredPermission: null,
    listHref: "/admin/trade/reports?scope=user",
    // 「회원」 탭으로 여는 메뉴가 없다 (거래 신고 메뉴 = 거래글 탭) → 배지 없음
    sidebarMenuKeys: [],
    titleKey: "admin_queue_trade_user_reports_title",
    domainKey: "admin_queue_trade_user_reports_domain",
    ctaKey: "admin_queue_trade_user_reports_cta",
    group: "reports",
  },
  {
    key: "community_reports",
    sources: ["community_reports"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "RT_REQUIRED",
    soundEligible: true,
    requiredPermission: "reports",
    listHref: "/admin/community/reports?status=pending",
    // 감사 3단계 DB10: 전체 신고함 배지 제외 (단위가 다른 숫자를 더하지 않는다)
    sidebarMenuKeys: ["community-feed-reports"],
    titleKey: "admin_queue_community_reports_title",
    domainKey: "admin_queue_community_reports_domain",
    ctaKey: "admin_queue_community_reports_cta",
    group: "reports",
  },
  {
    key: "store_reports",
    sources: ["store_reports"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "RT_REQUIRED",
    soundEligible: true,
    requiredPermission: "business" /* DIPICK 감사 v2 매장-10: 목록·처리 API 와 같은 키 */,
    listHref: "/admin/store-reports?status=open",
    sidebarMenuKeys: ["store-reports-admin"],
    titleKey: "admin_queue_store_reports_title",
    domainKey: "admin_queue_store_reports_domain",
    ctaKey: "admin_queue_store_reports_cta",
    group: "reports",
  },
  {
    key: "messenger_actionable",
    sources: ["community_messenger_reports"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: "chats",
    // C-10 / J-AMD-4: 메신저 신고는 채팅 신고 단일 큐에서 처리 (통화 기록 화면 아님).
    listHref: "/admin/chats/reported?type=messenger",
    sidebarMenuKeys: ["chat-reported"],
    titleKey: "admin_queue_messenger_actionable_title",
    domainKey: "admin_queue_messenger_actionable_domain",
    ctaKey: "admin_queue_messenger_actionable_cta",
    group: "reports",
  },
  {
    key: "delivery_ad_ops",
    sources: ["admin_ads_ledger_rows"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: null,
    // 감사 v3 6-1: 승인 대기 화면에서 배달 광고 2종만. 숫자 = RPC 가 같은 원장(admin_ads_ledger_rows ·
    // status_tab pending · 삭제 제외)으로 센다 (DB 20271202170000 · Owner 승인 2026-12-02).
    listHref: "/admin/advertising/approvals?kind=delivery_banner,delivery_sponsored",
    sidebarMenuKeys: ["ads-console-approvals"],
    titleKey: "admin_queue_delivery_ad_ops_title",
    domainKey: "admin_queue_delivery_ad_ops_domain",
    ctaKey: "admin_queue_delivery_ad_ops_cta",
    group: "ads",
  },
  {
    key: "feed_ad_requests",
    sources: ["feed_ad_requests"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "RT_REQUIRED",
    soundEligible: true,
    requiredPermission: null,
    listHref: "/admin/advertising/applications?kind=feed_member&status=pending",
    sidebarMenuKeys: ["ads-console-approvals"],
    titleKey: "admin_queue_feed_ad_requests_title",
    domainKey: "admin_queue_feed_ad_requests_domain",
    ctaKey: "admin_queue_feed_ad_requests_cta",
    group: "ads",
  },
  {
    key: "trade_promo_pending",
    sources: ["point_promotion_orders"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: null,
    // 감사 3단계 DB6: 옛 주소(boosts)를 거치지 않고 전체 광고 · 상위노출 · 마켓 · 승인 대기로 바로 연다
    listHref: "/admin/advertising/ads?group=promotion&domain=trade&status=pending",
    // 감사 3단계 DB8: 이 거름 목록을 여는 메뉴가 없다 (전체 광고 메뉴 = 모든 광고 · 승인 대기 메뉴 = 상위노출 제외) → 배지 없음
    sidebarMenuKeys: [],
    titleKey: "admin_queue_trade_promo_pending_title",
    domainKey: "admin_queue_trade_promo_pending_domain",
    ctaKey: "admin_queue_trade_promo_pending_cta",
    group: "ads",
  },
  {
    key: "platform_popup_pending",
    sources: ["admin_ads_ledger_rows"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: null,
    // 감사 v3 6-1: 사장님 팝업(popup_owner)만. 숫자 = 같은 원장·같은 거름 (캠페인 검토 + 캠페인 전 신청, DB 20271202170000)
    listHref: "/admin/advertising/approvals?kind=popup_owner",
    sidebarMenuKeys: ["ads-console-approvals"],
    titleKey: "admin_queue_platform_popup_pending_title",
    domainKey: "admin_queue_platform_popup_pending_domain",
    ctaKey: "admin_queue_platform_popup_pending_cta",
    group: "ads",
  },
  {
    key: "partner_pending",
    sources: ["delivery_ad_partner_memberships"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: null,
    listHref: `${DELIVERY_AD_ADMIN_ROUTES.partnerMemberships}?status=PENDING_REVIEW`,
    sidebarMenuKeys: [],
    titleKey: "admin_queue_partner_pending_title",
    domainKey: "admin_queue_partner_pending_domain",
    ctaKey: "admin_queue_partner_pending_cta",
    group: "stores",
  },
  {
    key: "support_actionable",
    sources: ["support_cases"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "RT_REQUIRED",
    soundEligible: true,
    requiredPermission: "support",
    listHref: "/admin/support?filter=ACTIONABLE#action-required",
    sidebarMenuKeys: ["cp-support-center"],
    titleKey: "admin_queue_support_actionable_title",
    domainKey: "admin_queue_support_actionable_domain",
    ctaKey: "admin_queue_support_actionable_cta",
    group: "support",
  },
  {
    key: "event_owner_requests",
    sources: ["platform_event_owner_requests"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: null,
    // 감사 v3 6-1 누락: 사장님 이벤트 신청 (submitted·under_review = 목록 ?status=pending) — RPC 칸 (DB 20271202170000)
    listHref: "/admin/platform-event-owner-requests?status=pending",
    sidebarMenuKeys: ["promotion-owner-requests"],
    titleKey: "admin_queue_event_owner_requests_title",
    domainKey: "admin_queue_event_owner_requests_domain",
    ctaKey: "admin_queue_event_owner_requests_cta",
    group: "stores",
  },
  {
    key: "store_applications",
    sources: ["stores"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "RT_REQUIRED",
    soundEligible: true,
    requiredPermission: null,
    listHref: "/admin/stores?status=actionable",
    sidebarMenuKeys: ["stores-commerce"],
    titleKey: "admin_queue_store_applications_title",
    domainKey: "admin_queue_store_applications_domain",
    ctaKey: "admin_queue_store_applications_cta",
    group: "stores",
  },
  {
    key: "store_inquiry_open",
    sources: ["store_inquiries"],
    // Buyer → store questions; the owner answers (me/stores/.../inquiries). Monitoring only.
    nextActor: "owner",
    lifecycle: "active",
    priority: "P2_INFORMATIONAL",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: null,
    listHref: "/admin/store-inquiries?status=open",
    sidebarMenuKeys: [],
    titleKey: "admin_queue_store_inquiry_open_title",
    domainKey: "admin_queue_store_inquiry_open_domain",
    ctaKey: "admin_queue_store_inquiry_open_cta",
    group: "stores",
  },
  {
    // 재감사 v2 1-1: 모임 신고 (received·reviewing) = 신고함 「모임 신고」 탭 「처리 대기」
    key: "moim_reports",
    sources: ["moim_reports"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: "moim",
    listHref: "/admin/community/moims/reports?status=open",
    sidebarMenuKeys: ["community-feed-reports"],
    titleKey: "admin_queue_moim_reports_title",
    domainKey: "admin_queue_moim_reports_domain",
    ctaKey: "admin_queue_moim_reports_cta",
    group: "reports",
  },
  {
    // 재감사 v2 §3-2: 거래 채팅 신고 = reports(chat_room·chat_message) + 옛 chat_reports — 채팅 신고 「거래 채팅」 탭
    key: "trade_chat_reports",
    sources: ["reports", "chat_reports"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    // 채팅 신고 화면(/admin/chats/reported) 목록 API = requireChatAdmin (chats)
    requiredPermission: "chats",
    listHref: "/admin/chats/reported?type=trade",
    sidebarMenuKeys: ["chat-reported"],
    titleKey: "admin_queue_trade_chat_reports_title",
    domainKey: "admin_queue_trade_chat_reports_domain",
    ctaKey: "admin_queue_trade_chat_reports_cta",
    group: "reports",
  },
  {
    // 재감사 v2 §3-3: 피드 광고 신고 = 광고·배너 › 제재 「신고된 광고」 (처리 대기 신고가 있는 광고 수 — 목록 한 줄 = 광고 1개)
    key: "feed_ad_reports",
    sources: ["reports"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: "ads",
    listHref: "/admin/advertising/sanctions?tab=reported",
    sidebarMenuKeys: ["ads-console-sanctions"],
    titleKey: "admin_queue_feed_ad_reports_title",
    domainKey: "admin_queue_feed_ad_reports_domain",
    ctaKey: "admin_queue_feed_ad_reports_cta",
    group: "reports",
  },
  {
    // 재감사 v2 §3-4: 운영자 팝업(popup_admin)·당겨서 새로고침(ptr) 검토 요청 — 승인 대기 화면이 보이는 6종류 중 빠졌던 2종
    key: "operator_popup_pending",
    sources: ["platform_popup_campaigns"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: null,
    listHref: "/admin/advertising/approvals?kind=popup_admin,ptr",
    sidebarMenuKeys: ["ads-console-approvals"],
    titleKey: "admin_queue_operator_popup_pending_title",
    domainKey: "admin_queue_operator_popup_pending_domain",
    ctaKey: "admin_queue_operator_popup_pending_cta",
    group: "ads",
  },
  {
    // 재감사 v2 결정 5: 재무 「처리 대기」의 상품권 지급 — 종에도 (지급할 상품권 매출이 남은 매장 수)
    key: "gift_payout_pending",
    sources: ["stores"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: "business",
    processPermission: "finance" /* 병합 전 재감사 5: 처리 = requireAdminMoneyAction */,
    // 재무 「처리 대기」 상품권 지급 줄과 같은 처리 화면 (상품권 › 정산 장부)
    listHref: "/admin/gift-certificates?tab=ledger&ledger=settlement",
    sidebarMenuKeys: [],
    titleKey: "admin_queue_gift_payout_pending_title",
    domainKey: "admin_queue_gift_payout_pending_domain",
    ctaKey: "admin_queue_gift_payout_pending_cta",
    group: "finance",
  },
  {
    // 재감사 v2 결정 5: 재무 「처리 대기」의 플랫폼 쿠폰 지급 — 종에도 (지급할 주문 수 = store_platform_payable_page payable)
    key: "platform_coupon_payable",
    sources: ["store_orders"],
    nextActor: "admin",
    lifecycle: "active",
    priority: "P1_ACTION_REQUIRED",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: "business",
    listHref: "/admin/store-settlements?tab=payable",
    sidebarMenuKeys: [],
    titleKey: "admin_queue_platform_coupon_payable_title",
    domainKey: "admin_queue_platform_coupon_payable_domain",
    ctaKey: "admin_queue_platform_coupon_payable_cta",
    group: "finance",
  },
  {
    key: "store_charges",
    sources: ["store_point_charge_requests"],
    // AST-002 archived store-credit requests — NOT Cash. Mutations 410 (CUT E).
    nextActor: "system",
    lifecycle: "legacy_archive",
    priority: "P3_SILENT",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: "business",
    listHref: null,
    sidebarMenuKeys: [],
    titleKey: "admin_queue_store_charges_title",
    domainKey: "admin_queue_store_charges_domain",
    ctaKey: null,
    group: "finance",
  },
  {
    key: "member_inquiry_open",
    sources: ["member_admin_note_threads"],
    // A2-2: legacy Care removed from actionable queue (support_cases is canonical).
    nextActor: "system",
    lifecycle: "legacy_archive",
    priority: "P3_SILENT",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: null,
    listHref: null,
    sidebarMenuKeys: [],
    titleKey: "admin_queue_member_inquiry_open_title",
    domainKey: "admin_queue_member_inquiry_open_domain",
    ctaKey: null,
    group: "support",
  },
  {
    key: "platform_inquiry_open",
    sources: ["platform_admin_inquiries"],
    // A2-2: legacy platform inbox — archive only.
    nextActor: "system",
    lifecycle: "legacy_archive",
    priority: "P3_SILENT",
    rt: "POLL_SUFFICIENT",
    soundEligible: false,
    requiredPermission: null,
    listHref: null,
    sidebarMenuKeys: [],
    titleKey: "admin_queue_platform_inquiry_open_title",
    domainKey: "admin_queue_platform_inquiry_open_domain",
    ctaKey: null,
    group: "support",
  },
];

/**
 * 이 관리자가 이 칸의 숫자·종·소리를 받는지 — 화면 열람 키 + (있으면) 처리 키 둘 다.
 * `allowed(key)` = 권한 키 판정(단일 정의 `adminPermissionKeyAllowed`, 함의 포함). 최고관리자 판정은 부르는 쪽.
 */
export function adminQueueCategoryPermitted(
  def: Pick<AdminActionQueueCategoryDef, "requiredPermission" | "processPermission">,
  allowed: (key: AdminPermissionKey) => boolean
): boolean {
  if (def.requiredPermission && !allowed(def.requiredPermission)) return false;
  if (def.processPermission && !allowed(def.processPermission)) return false;
  return true;
}

export const ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY: ReadonlyMap<
  AdminActionQueueCategory,
  AdminActionQueueCategoryDef
> = new Map(ADMIN_ACTION_QUEUE_REGISTRY.map((d) => [d.key, d]));

export function getAdminActionQueueCategoryDef(
  key: AdminActionQueueCategory
): AdminActionQueueCategoryDef {
  const def = ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY.get(key);
  if (!def) throw new Error(`unknown_admin_action_queue_category:${key}`);
  return def;
}

/** Admin Bell total membership — derived, never hand-listed. */
export function isAdminActionQueueTotalCategory(def: AdminActionQueueCategoryDef): boolean {
  return def.lifecycle === "active" && def.nextActor === "admin";
}

export const ADMIN_ACTION_QUEUE_TOTAL_CATEGORIES: readonly AdminActionQueueCategory[] =
  ADMIN_ACTION_QUEUE_REGISTRY.filter(isAdminActionQueueTotalCategory).map((d) => d.key);

/** Categories rendered as Action Queue cards (admin workload + owner monitoring). */
export const ADMIN_ACTION_QUEUE_CARD_CATEGORIES: readonly AdminActionQueueCategory[] =
  ADMIN_ACTION_QUEUE_REGISTRY.filter((d) => d.lifecycle === "active" && d.listHref).map((d) => d.key);

/** Back-compat META view (priority / rt / sound) derived from the registry. */
export const ADMIN_ACTION_QUEUE_META: Record<
  AdminActionQueueCategory,
  { priority: AdminActionQueuePriority; rt: AdminActionQueueRtPolicy; soundEligible: boolean }
> = Object.fromEntries(
  ADMIN_ACTION_QUEUE_REGISTRY.map((d) => [
    d.key,
    { priority: d.priority, rt: d.rt, soundEligible: d.soundEligible },
  ])
) as Record<
  AdminActionQueueCategory,
  { priority: AdminActionQueuePriority; rt: AdminActionQueueRtPolicy; soundEligible: boolean }
>;

/** Category status in API responses — "unavailable" / "forbidden" MUST NOT render as 0. */
export type AdminActionQueueCategoryStatus = "ok" | "unavailable" | "forbidden";

export type AdminActionQueueCategoryResult = {
  key: AdminActionQueueCategory;
  /** null when status ≠ ok */
  count: number | null;
  status: AdminActionQueueCategoryStatus;
  inTotal: boolean;
  nextActor: AdminActionQueueNextActor;
  listHref: string | null;
};

/** Sidebar badge = Σ ok counts of categories mapped to the menu key. */
export function sumAdminQueueCountsForMenuKey(
  menuKey: string,
  categories: readonly AdminActionQueueCategoryResult[]
): number {
  let n = 0;
  for (const c of categories) {
    if (c.status !== "ok" || c.count == null) continue;
    const def = ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY.get(c.key);
    if (def?.sidebarMenuKeys.includes(menuKey)) n += c.count;
  }
  return n;
}

/** True when any category mapped to the menu key could not be counted. */
export function menuKeyHasUnavailableAdminQueue(
  menuKey: string,
  categories: readonly AdminActionQueueCategoryResult[]
): boolean {
  return categories.some((c) => {
    if (c.status !== "unavailable") return false;
    return ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY.get(c.key)?.sidebarMenuKeys.includes(menuKey) ?? false;
  });
}

/**
 * Collapsed sidebar group badge = Σ ok counts of categories mapped to ANY of the descendant menu keys.
 * A category mapped to two children is counted once (감사 2026-11-24 — 접힌 묶음 안 대기 건이 안 보였다).
 */
export function sumAdminQueueCountsForMenuKeys(
  menuKeys: readonly string[],
  categories: readonly AdminActionQueueCategoryResult[]
): number {
  if (menuKeys.length === 0) return 0;
  let n = 0;
  for (const c of categories) {
    if (c.status !== "ok" || c.count == null) continue;
    const keys = ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY.get(c.key)?.sidebarMenuKeys ?? [];
    if (keys.some((k) => menuKeys.includes(k))) n += c.count;
  }
  return n;
}

/** True when any category mapped to any of the menu keys could not be counted. */
export function menuKeysHaveUnavailableAdminQueue(
  menuKeys: readonly string[],
  categories: readonly AdminActionQueueCategoryResult[]
): boolean {
  if (menuKeys.length === 0) return false;
  return categories.some((c) => {
    if (c.status !== "unavailable") return false;
    const keys = ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY.get(c.key)?.sidebarMenuKeys ?? [];
    return keys.some((k) => menuKeys.includes(k));
  });
}

/** Bell digit: "99+" only when the VALID total is ≥ 100. */
export function formatAdminBellBadge(total: number): string {
  return total > 99 ? "99+" : String(total);
}

/**
 * 사이드바 배지 메뉴 → 도착 화면 (재감사 v2 §3 「배지 등록부 항목마다 도착 화면」).
 * - `href` = 메뉴 주소 (admin-menu.ts 가 `adminQueueBadgeLandingHref` 로 가져다 쓴다 — 손으로 적지 않음).
 * - `tabs` = 같은 화면 안 탭으로 나눠 보이는 칸 (탭마다 그 칸 숫자를 배지로 붙인다).
 * - 이 메뉴에 묶인 칸(`sidebarMenuKeys`)은 `href` 의 목록 또는 `tabs` 중 정확히 한 곳에서 같은 거름으로 보여야 한다
 *   (`dashboard-link-filter-contract.test.ts`).
 */
export type AdminQueueBadgeLanding = {
  href: string;
  /** href 가 바로 보이는 칸 */
  categories: readonly AdminActionQueueCategory[];
  tabs?: readonly { categories: readonly AdminActionQueueCategory[]; href: string }[];
};

const listHrefOf = (key: AdminActionQueueCategory): string => {
  const href = ADMIN_ACTION_QUEUE_REGISTRY_BY_KEY.get(key)?.listHref;
  if (!href) throw new Error(`admin_queue_landing_without_list:${key}`);
  return href;
};

export const ADMIN_QUEUE_BADGE_LANDINGS: Readonly<Record<string, AdminQueueBadgeLanding>> = {
  "delivery-operation-alerts": { href: listHrefOf("delivery_alerts"), categories: ["delivery_alerts"] },
  "delivery-orders-action-queue": { href: listHrefOf("orders_attention"), categories: ["orders_attention"] },
  // 매장 정산 배지 = 환불 검토 → 「환불 검토」 탭으로 연다 (재감사 v2 §3-5)
  "store-settlements-admin": { href: listHrefOf("settlements_actionable"), categories: ["settlements_actionable"] },
  // 충전 승인 배지 = 포인트 + Cash → 「전체」 탭(화면 기본 탭) · 기본 상태 = 처리 대기 (재감사 v2 §3-6)
  "ads-authority-charge-inquiry": {
    href: "/admin/advertising/charges",
    categories: ["user_charges", "cash_charges"],
  },
  "finance-withdrawals": { href: listHrefOf("coin_withdrawals"), categories: ["coin_withdrawals"] },
  // 거래 신고 화면 기본 탭(scope 없음) = 거래글 · 기본 상태 = 처리 대기
  "reports-posts": { href: "/admin/trade/reports", categories: ["reports"] },
  // 신고함: 정보 공유 신고 탭(기본 = 처리 대기) + 모임 신고 탭
  "community-feed-reports": {
    href: "/admin/community/reports",
    categories: ["community_reports"],
    tabs: [{ categories: ["moim_reports"], href: listHrefOf("moim_reports") }],
  },
  // 매장 신고 화면 기본 상태 = 처리 대기(open) — 메뉴 주소는 그대로
  "store-reports-admin": { href: "/admin/store-reports", categories: ["store_reports"] },
  // 채팅 신고: 메신저 탭 + 거래 채팅 탭 (재감사 v2 §3)
  "chat-reported": {
    href: listHrefOf("messenger_actionable"),
    categories: ["messenger_actionable"],
    tabs: [{ categories: ["trade_chat_reports"], href: listHrefOf("trade_chat_reports") }],
  },
  // 승인 대기 = 승인 받는 6종류 전부 (재감사 v2 §3-4)
  "ads-console-approvals": {
    href: "/admin/advertising/approvals",
    categories: ["delivery_ad_ops", "feed_ad_requests", "platform_popup_pending", "operator_popup_pending"],
  },
  "ads-console-sanctions": {
    href: "/admin/advertising/sanctions",
    categories: [],
    tabs: [{ categories: ["feed_ad_reports"], href: listHrefOf("feed_ad_reports") }],
  },
  "cp-support-center": { href: "/admin/support", categories: ["support_actionable"] },
  // 사장님 이벤트 신청 배지 = 제출·심사 중 → 「심사 대기」 거름 (재감사 v2 §3-7)
  "promotion-owner-requests": { href: listHrefOf("event_owner_requests"), categories: ["event_owner_requests"] },
  "stores-commerce": { href: "/admin/stores", categories: ["store_applications"] },
};

/** 배지 메뉴 주소 — admin-menu.ts 전용 (등록되지 않은 메뉴 키면 즉시 실패) */
export function adminQueueBadgeLandingHref(menuKey: string): string {
  const l = ADMIN_QUEUE_BADGE_LANDINGS[menuKey];
  if (!l) throw new Error(`admin_queue_badge_landing_missing:${menuKey}`);
  return l.href;
}

/** 화면 안 탭 배지 — 탭 주소에 묶인 칸들의 숫자 합 (ok 인 것만) */
export function sumAdminQueueCountsForCategories(
  keys: readonly AdminActionQueueCategory[],
  categories: readonly AdminActionQueueCategoryResult[]
): number {
  let n = 0;
  for (const c of categories) {
    if (c.status === "ok" && c.count != null && keys.includes(c.key)) n += c.count;
  }
  return n;
}
