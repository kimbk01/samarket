/**
 * 플랫폼 Admin 메뉴 SSOT (CUT J workspaces)
 * LOCK: docs/admin/platform-admin-ia-lock.md
 *
 * Workspaces (어드민 감사 4단계 §1-2 · 2026-12-03 — 상단 탭 11개, 「프로모션」 삭제):
 * [DIBAY 공통] dashboard · members · finance · ads · support · notifications · system
 * [서비스]     delivery · trade · community · messenger
 * 묶음 = `ADMIN_WORKSPACE_GROUP_BY_ID` (lib/admin/admin-workspace-routing.ts)
 *
 * J-AMD-5 (design v4 O-1..O-3): group labels renamed via i18n values only; system → 플랫폼 운영
 * sections (앱 화면 구성 · 공통 콘텐츠); master-only 「내부 도구」 under system.
 *
 * Invariants:
 * - path(쿼리·hash 포함) 하나당 visible leaf 하나
 * - redirect-only route는 leaf 금지
 * - section header는 path 없음 (parent === first-child URL 금지)
 * - path 가 있는 leaf 는 모두 실제 페이지가 있어야 한다 (플랫폼 감사 v3 §7 · 2026-12-02: FAQ 정의와 pendingRoute 예외 삭제)
 */

import type { MessageKey } from "@/lib/i18n/messages";

export type AdminMenuRole = "master" | "admin" | "operator" | "viewer";

/** 메뉴 연결 상태: 완료 / 부분 / 미연결. 미지정 시 하위로부터 자동 계산 */
export type AdminMenuStatus = "done" | "partial" | "todo";

export interface AdminMenuItem {
  key: string;
  title: string;
  titleKey?: MessageKey;
  /** canonical path — leaf만. section header는 생략 */
  path?: string;
  /** active 판정용 추가 path (별도 메뉴 노드 아님) */
  matchPaths?: string[];
  /**
   * `path` 를 열 권한이 없을 때 대신 보일 주소(앞에서부터 처음 열 수 있는 것). 한 메뉴가 권한이 다른 두 화면을 탭으로 묶을 때
   * (예: 신고함 = 정보 공유 신고[reports] + 모임 신고[moim]) 한쪽 권한만 있는 관리자도 메뉴가 보이게 한다.
   */
  fallbackPaths?: string[];
  /**
   * If true, `path` matches only the exact pathname (no `/child` prefix match).
   * Used so Ads 관제 (`/admin/delivery-ads`) does not steal active state from
   * Delivery ops detail (`/admin/delivery-ads/[id]`).
   */
  exactPath?: true;
  /**
   * Active when current pathname is under one of these prefixes
   * (loses to longer exact siblings in the same scope).
   */
  matchPathPrefixes?: string[];
  icon?: string;
  roles?: AdminMenuRole[];
  children?: AdminMenuItem[];
  /** 연결 상태. 미지정이면 하위 메뉴 기준 자동 계산 */
  status?: AdminMenuStatus;
  /**
   * false면 PUBLIC sidebar에서 숨김 (deep-link / findAdminMenuByKey KEEP).
   * Ads SSOT: ads-legacy retired from PUBLIC nav; canonical 7 leaves remain.
   */
  sidebarPublic?: boolean;
  /**
   * 진입점 별칭 (재감사 E-8 · Owner 승인 2026-10-30) — 같은 화면의 원래 메뉴(canonical)는 다른 워크스페이스에 있다.
   * 별칭으로 들어오면 그 워크스페이스를 기억해 상세·편집·페이지 이동에도 유지하고(`resolveActiveWorkspace` preferred),
   * 기억이 없을 때(주소 직접 입력)는 원래 메뉴가 이긴다. 원장·화면·URL 은 하나다.
   */
  entryAlias?: true;
}

const ADMIN_MENU_TITLE_KEY_BY_ITEM_KEY: Partial<Record<string, MessageKey>> = {
  // Workspaces
  dashboard: "admin_menu_home",
  home: "admin_menu_home",
  members: "admin_menu_members",
  common: "admin_menu_common",
  "customer-platform": "admin_menu_customer_platform",
  community: "admin_menu_community",
  trade: "admin_menu_trade",
  delivery: "admin_menu_delivery",
  messenger: "admin_menu_messenger",
  finance: "admin_menu_finance",
  ads: "admin_menu_ads",
  promotion: "admin_menu_promotion",
  "promotion-home": "admin_menu_promotion_home",
  "promotion-events": "admin_menu_promotion_events",
  "promotion-popup": "admin_menu_promotion_popup",
  "promotion-ptr-ads": "admin_menu_promotion_ptr_ads",
  "promotion-notifications": "admin_menu_promotion_notifications",
  "promotion-owner-requests": "admin_menu_promotion_owner_requests",
  support: "admin_menu_support",
  notifications: "admin_menu_notifications",
  system: "admin_menu_system",
  growth: "admin_menu_growth",
  "app-config": "admin_menu_app_config",
  "platform-ops": "admin_menu_platform_ops",

  // CUT J sections
  "finance-member-point": "admin_menu_cp_points_member",
  // Admin IA R1 (IA-05): 허브 「재무 관제」와 라벨 중복 해소
  "finance-store-currency": "admin_menu_finance_store_section",
  "ads-delivery-ops": "admin_menu_ads_delivery",
  // 광고 어드민 통합 (Owner 「권장안대로 승인」 2026-12-01 · 설계 v3 §4) — 광고·배너 10개 메뉴 · 도메인 메뉴 광고 링크 하나
  // 메뉴 라벨 = 각 화면 제목 키 하나 (승인 대기·광고 등록·상품·가격·자리·순서·결제·환불 내역·충전 승인 = C2 화면 키)
  "ads-console-all": "ads_console_menu_all",
  "ads-console-approvals": "ads_console_c2_approvals_title",
  "ads-console-new": "ads_console_c2_new_title",
  "ads-console-sanctions": "ads_console_menu_sanctions",
  "ads-console-payments": "ads_console_c2_payments_title",
  "ads-authority-placements": "ads_console_c2_placements_title",
  "ads-authority-products": "ads_console_c2_products_title",
  "ads-authority-history": "admin_menu_ads_authority_history",
  "ads-authority-charge-inquiry": "ads_console_c2_charges_title",
  // 어드민 감사 6단계 (§5-6): 마켓·배달 광고 범위판 — 메뉴 이름 = 범위판 화면 제목 (정보 공유 범위판과 같은 이름)
  "delivery-ads-ledger": "admin_menu_delivery_ads_scope_list",
  "delivery-ads-approvals": "admin_menu_community_ads_approvals",
  "delivery-ads-placements": "admin_menu_community_ads_placements",
  "delivery-ads-products": "admin_menu_community_ads_products",
  "delivery-ads-new": "admin_menu_community_ads_new",
  "trade-ads-ledger": "admin_menu_community_ads_list",
  "trade-ads-approvals": "admin_menu_community_ads_approvals",
  "trade-ads-placements": "admin_menu_community_ads_placements",
  "trade-ads-products": "admin_menu_community_ads_products",
  "trade-ads-new": "admin_menu_community_ads_new",
  "community-ads-ledger": "admin_menu_community_ads_list",
  "promotion-ads-ledger": "ads_console_menu_domain_ads",
  "delivery-ads-cash-queue": "admin_menu_delivery_ads_cash_queue",
  "delivery-ads-cash-charges": "admin_menu_delivery_ads_cash_queue",
  "delivery-ads-ops-entry": "admin_menu_delivery_ads_ops",
  "delivery-ads-products-entry": "admin_menu_delivery_ads_commercial",
  "ads-placement-map": "admin_menu_placement_map",
  "ads-trade-promote": "admin_menu_ads_promote_group",
  "ads-applications-group": "admin_menu_ads_applications_group",
  "ads-execution-group": "admin_menu_ads_execution_group",
  "ads-products-group": "admin_menu_ads_products_group",
  "ads-community-promote": "admin_menu_ads_community_promote",
  "support-legacy": "admin_menu_store_inquiries",
  "system-members": "admin_menu_members",

  // CP
  "cp-dashboard": "admin_menu_cp_dashboard",
  "cp-action-queue": "admin_menu_cp_action_queue",
  "cp-monitoring": "admin_menu_cp_monitoring",
  "cp-support": "admin_menu_cp_support",
  "cp-support-center": "admin_menu_cp_support_center",
  "cp-support-archive": "admin_menu_cp_support_archive",
  "cp-support-categories": "admin_menu_cp_support_categories",
  "admin-inbox": "admin_inbox_title",
  "cp-store-inquiry": "admin_menu_store_inquiries",
  "cp-member-assets": "admin_menu_cp_points_member",
  "cp-store-assets": "admin_menu_store_points",
  "cp-content": "admin_menu_cp_content",
  "cp-notice": "admin_menu_notices",
  "cp-legal": "admin_menu_legal",
  "cp-business": "admin_menu_business",
  "cp-notification-engine": "admin_menu_dibay_notification_campaigns",
  "points-charge": "admin_menu_points_charge",
  "points-plans": "admin_menu_points_plans",
  "points-ledger": "admin_menu_points_ledger",
  "points-policy": "admin_menu_points_policy",
  "points-execute": "admin_menu_points_execute",
  "points-expire": "admin_menu_points_expire",
  "apple-iap": "admin_menu_apple_iap",
  "store-points-admin": "admin_menu_store_points",
  "store-point-charges-admin": "admin_menu_store_point_charges",
  "store-point-ledger-admin": "admin_menu_store_point_ledger",
  "finance-transactions": "admin_menu_finance_transactions",
  "finance-stores": "admin_menu_finance_stores",
  "finance-orders": "admin_menu_finance_orders",
  "finance-cash": "admin_menu_finance_cash",
  "finance-outstanding": "admin_menu_finance_outstanding",
  "finance-ads": "admin_menu_finance_ads",
  "finance-withdrawals": "admin_menu_finance_withdrawals",
  "finance-settings": "admin_menu_finance_settings",
  "store-point-policies-admin": "admin_menu_store_point_policies",
  "store-finance-admin": "admin_menu_store_finance",
  // Admin IA R1 (감사 2026-10-30 · Owner 권장안 승인) — 섹션·진입점 추가, 경로·원장 불변
  "members-section-accounts": "admin_menu_members_section_accounts",
  "users-crew-rep-policy": "admin_menu_users_crew_rep_policy",
  "members-section-moderation": "admin_menu_members_section_moderation",
  "members-section-admins": "admin_menu_members_section_admins",
  "member-benefits": "admin_menu_member_benefits",
  "delivery-ads-entry": "admin_menu_delivery_ads_entry",
  "ads-section-banners": "admin_menu_ads_section_banners",
  "ads-banners-overview": "admin_menu_ads_banners_overview",
  "ads-banners-promotion": "admin_menu_ads_banners_promotion",
  "ads-banners-mypage": "admin_menu_ads_banners_mypage",
  "promotion-section-campaigns": "admin_menu_promotion_section_campaigns",
  // 어드민 감사 4단계 (2026-12-03): 광고·이벤트 › 이벤트 · 배달·매장 › 광고·홍보 · 시스템 › 자료 · 자료 보관(= 화면 제목)
  "ads-section-events": "admin_menu_promotion_events",
  "delivery-section-ad-promo": "admin_menu_delivery_section_ad_promo",
  "system-section-data": "admin_menu_system_section_data",
  "system-section-app-settings": "admin_menu_app_config",
  "system-data-archive": "admin_menu_system_data_archive",
  "system-data-retention": "admin_menu_system_data_retention",
  // 재감사 (2026-10-30): 광고·배너 섹션·별칭 진입점(라벨 = 원래 메뉴 라벨), 리뷰·분류 중앙 진입
  "ads-section-operations": "admin_menu_ads_section_operations",
  "ads-section-popups": "admin_menu_ads_section_popups",
  "ads-section-promotions": "admin_menu_ads_section_promotions",
  "ads-section-startup": "admin_menu_ads_section_startup",
  "ads-popups-ptr": "admin_menu_promotion_ptr_ads",
  "ads-promo-events": "admin_menu_promotion_events",
  "ads-promo-owner-requests": "admin_menu_promotion_owner_requests",
  // 앱 진입 어드민 v3 (Owner 2026-11-17 「v3대로 진행」): 광고·배너 › 앱 진입 = 한눈에 보기 · OS 시작·첫 진입 · 인트로 · 팝업
  "ads-entry-overview": "admin_menu_app_entry_overview",
  "ads-startup-os": "admin_menu_app_entry_os_first_entry",
  "ads-startup-intro": "admin_menu_settings_intro",
  "ads-popups-popup": "admin_menu_promotion_popup",
  "members-reviews-store": "admin_menu_store_reviews",
  "members-reviews-trade": "admin_menu_trade_reviews",
  "promotion-section-taxonomy": "admin_menu_promotion_section_taxonomy",
  "taxonomy-trade": "admin_menu_taxonomy_trade",
  "taxonomy-community": "admin_menu_taxonomy_community",
  "taxonomy-delivery": "admin_menu_taxonomy_delivery",
  "delivery-banners": "admin_menu_domain_banners",
  "delivery-popups": "admin_menu_domain_popups",
  "delivery-ptr-ads": "admin_menu_domain_ptr_ads",
  "delivery-events": "admin_menu_domain_events",
  "trade-ad-placements": "admin_menu_domain_ad_placements",
  "trade-banners": "admin_menu_domain_banners",
  "trade-popups": "admin_menu_domain_popups",
  "trade-ptr-ads": "admin_menu_domain_ptr_ads",
  "trade-events": "admin_menu_domain_events",
  "community-ad-placements": "admin_menu_domain_ad_placements",
  "community-banners": "admin_menu_domain_banners",
  "community-lounge-ad-slots": "admin_lounge_slots_title",
  "community-popups": "admin_menu_domain_popups",
  "community-ptr-ads": "admin_menu_domain_ptr_ads",
  "community-events": "admin_menu_community_events",
  // Owner 결정 O-6 (2026-11-03): 도메인 메뉴에서 신청 처리 — 같은 공통 화면을 종류(`?family=`)로 걸러 연다
  "delivery-store-promo-requests": "admin_menu_domain_store_promo_requests",
  "delivery-owner-popup-requests": "admin_menu_domain_owner_popup_requests",
  "trade-member-banner-requests": "admin_menu_domain_member_banner_requests",
  "community-member-banner-requests": "admin_menu_domain_member_banner_requests",
  "community-boost-prices": "admin_menu_domain_boost_prices",
  "cp-support-appeals": "admin_menu_cp_support_appeals",
  "cp-support-store-inquiries": "admin_menu_cp_support_store_inquiries",

  // Members
  users: "admin_menu_users",
  "global-reports": "admin_menu_reports_observation",
  "audit-logs": "admin_menu_dev_audit",
  "push-devices": "admin_menu_push_devices",
  "notifications-history": "admin_menu_notifications_history",
  "notifications-auto": "admin_menu_notifications_auto",

  // Moderation
  "reports-posts": "admin_menu_trade_reports",
  "reports-logs": "admin_menu_reports_logs",
  "reviews-trade": "admin_menu_trade_reviews",
  "store-reports-admin": "admin_menu_store_reports",
  "store-reviews-admin": "admin_menu_store_reviews",
  "chat-reported": "admin_menu_chat_report_queue",

  // Trade
  "trade-hub": "admin_menu_trade_hub",
  "posts-management": "admin_menu_posts_management",
  "jobs-management": "admin_menu_jobs_management",
  "trade-settings": "admin_menu_trade_settings",
  "menu-trade": "admin_menu_menu_trade",
  "chat-trade-flow": "admin_menu_chat_flow",

  // Community
  "community-hub": "admin_menu_community",
  "community-home": "admin_community_home_title",
  "community-boards": "admin_menu_boards",
  "community-sections": "admin_menu_feed_sections",
  "community-topics": "admin_menu_community_topics",
  "community-feed-settings": "admin_menu_feed_settings",
  "community-posts": "admin_menu_community_posts",
  "community-external-import": "admin_menu_community_external_import",
  "community-comments": "admin_menu_community_comments",
  "community-feed-reports": "admin_menu_community_reports",
  "community-point-policies": "admin_menu_community_point_policies",
  "community-promotions": "admin_menu_community_promotions",
  "community-section-ops": "admin_menu_community_section_ops",
  "community-section-content": "admin_menu_community_section_content",
  "community-section-moderation": "admin_menu_community_section_moderation",
  "community-section-promo-point": "admin_menu_community_section_promo_point",
  "community-section-settings": "admin_menu_community_section_settings",
  "community-section-members": "admin_menu_community_section_members",
  "community-section-promotion": "admin_menu_community_section_promotion",
  "community-section-notifications": "admin_menu_community_section_notifications",
  "community-ads-approvals": "admin_menu_community_ads_approvals",
  "community-ads-placements": "admin_menu_community_ads_placements",
  "community-ads-products": "admin_menu_community_ads_products",
  "community-ads-new": "admin_menu_community_ads_new",
  "community-notifications-new": "admin_menu_community_notifications_new",
  "community-notifications-sent": "admin_menu_community_notifications_sent",
  "community-notifications-templates": "admin_menu_community_notifications_templates",
  "community-section-support": "admin_menu_community_section_support",
  "community-restrictions": "admin_menu_community_restrictions",
  "community-appeals": "admin_menu_community_appeals",
  "community-members": "admin_menu_community_members",
  // 모임 어드민 (설계 moim §8 · M5)
  "community-section-moim": "admin_menu_community_section_moim",
  "community-moims": "admin_menu_community_moims",
  "community-moim-host-requests": "admin_menu_community_moim_host_requests",
  "community-moim-sanctions": "admin_menu_community_moim_sanctions",
  "community-moim-categories": "admin_menu_community_moim_categories",
  "community-moim-policies": "admin_menu_community_moim_policies",
  "community-points": "admin_menu_community_points",
  "community-point-charges": "admin_menu_community_point_charges",
  "community-support": "admin_menu_community_support",
  "community-notices": "admin_menu_community_notices",
  "community-audit": "admin_menu_community_audit",
  "community-stats": "admin_menu_community_stats",

  // Delivery — section headers (path 없음) + leaves
  "delivery-section-policies": "admin_menu_delivery_section_policies",
  "delivery-section-settings": "admin_menu_delivery_section_settings",
  "delivery-section-operations": "admin_menu_delivery_section_operations",
  "delivery-section-management": "admin_menu_delivery_section_management",
  "delivery-section-platform": "admin_menu_delivery_section_platform",
  "delivery-section-stores": "admin_menu_delivery_section_stores",
  "delivery-section-field": "admin_menu_delivery_section_field",
  "delivery-section-fees": "admin_menu_delivery_section_fees",
  "delivery-section-promotions": "admin_menu_delivery_section_promotions",
  "delivery-section-records": "admin_menu_delivery_section_records",
  "delivery-screens": "admin_menu_delivery_screens",
  "delivery-menus": "admin_menu_delivery_menus",
  "delivery-section-home-layout": "admin_menu_delivery_section_home_layout",
  "stores-commerce": "admin_menu_store_review_queue",
  "store-partner-agreements": "admin_menu_store_partner_agreements",
  "store-owner-notices": "admin_menu_store_owner_notices",
  "store-discovery-control": "admin_menu_store_discovery_control",
  "store-insertions-control": "admin_menu_store_insertions_control",
  "store-ads-control": "admin_menu_store_ads_control",
  "delivery-ads-control": "admin_menu_delivery_ads_control",
  "ads-advertising-workspace": "ads_console_menu_overview",
  "delivery-ads-ops": "admin_menu_delivery_ads_ops",
  "delivery-ads-commercial": "admin_menu_delivery_ads_commercial",
  "store-banner-ads-control": "admin_menu_store_banner_ads_control",
  "store-ads-section": "admin_menu_store_ads_section",
  "store-coupons-control": "admin_menu_store_coupons_control",
  "store-coupon-control-center": "admin_menu_store_coupon_control_center",
  "gift-certificates": "admin_menu_gift_certificates",
  "store-promo-control": "admin_menu_store_promo_control",
  "stores-home-management": "admin_menu_stores_home_management",
  "stores-home-shelves": "admin_menu_stores_home_shelves",
  "stores-industries-management": "admin_menu_stores_industries_management",
  "stores-industry-primary": "admin_menu_stores_industry_primary",
  "stores-industry-secondary": "admin_menu_stores_industry_secondary",
  "stores-browse-policy": "admin_menu_stores_browse_policy",
  "stores-category-management": "admin_menu_stores_category_management",
  "stores-category-primary": "admin_menu_stores_category_primary",
  "stores-category-secondary": "admin_menu_stores_category_secondary",
  "stores-composition-policy": "admin_menu_stores_composition_policy",
  "store-settings-taxonomy": "admin_menu_store_settings_taxonomy",
  "store-settings-alerts": "admin_menu_store_settings_alerts",
  "delivery-ride-time": "admin_menu_delivery_ride_time",
  "delivery-order-buyers": "admin_menu_delivery_order_buyers",
  "delivery-bottom-nav": "admin_menu_delivery_bottom_nav",
  "store-products-admin": "admin_menu_store_products",
  "delivery-orders": "admin_menu_delivery_ops",
  "delivery-orders-list": "admin_menu_delivery_order_list",
  "delivery-orders-action-queue": "admin_menu_store_orders_action_queue",
  "delivery-orders-cancel": "admin_menu_delivery_cancel",
  "delivery-orders-refund": "admin_menu_delivery_refund",
  "delivery-orders-settlement": "admin_menu_delivery_settlement",
  "delivery-orders-reports": "admin_menu_delivery_reports",
  "delivery-orders-logs": "admin_menu_delivery_logs",
  "delivery-order-chats": "admin_menu_order_chats",
  "delivery-ops-console": "admin_menu_delivery_ops_console",
  "delivery-operations-stats": "admin_menu_delivery_operations_stats",
  "delivery-riders-ops": "admin_menu_delivery_riders_ops",
  "delivery-operation-alerts": "admin_menu_delivery_operation_alerts",
  "delivery-order-notifications": "admin_menu_order_notifications",
  "delivery-auto-actions": "admin_menu_delivery_auto_actions",
  "delivery-distance": "admin_menu_delivery_distance",
  "runtime-health": "admin_menu_runtime_health",
  "delivery-release-gate": "admin_menu_delivery_release_gate",
  "store-settlements-admin": "admin_menu_store_settlements",
  "store-fee-policies-admin": "admin_menu_store_fee_policies_admin",
  "store-fee-reliefs-admin": "admin_menu_store_fee_reliefs",
  "store-payment-events-admin": "admin_menu_store_payment_events",
  "commerce-settings-admin": "admin_menu_commerce_settings",
  "delivery-dashboard": "admin_menu_delivery_dashboard",
  "business-shops": "admin_menu_business_management",
  "messenger-hub": "admin_menu_messenger_hub",

  // Messenger
  "chat-all": "admin_menu_chat_all",
  "chat-trade": "admin_menu_chat_trade",
  // J-AMD-4 (Owner O-C12): chat workspace sections — 채팅방 / 신고·제재 / 통화 기록 / 시스템.
  "chat-messenger": "admin_menu_chat_call_records",
  "chat-messenger-perf": "admin_menu_chat_messenger_performance",
  "messenger-section-rooms": "admin_menu_chat_section_rooms",
  "messenger-section-reports": "admin_menu_chat_section_reports",
  "messenger-section-calls": "admin_menu_chat_section_calls",
  "messenger-section-system": "admin_menu_chat_section_system",
  "delivery-order-chats-messenger": "admin_menu_chat_rooms_store_order",
  "chat-group": "admin_menu_chat_rooms_group",
  "chat-general": "admin_menu_chat_rooms_general",
  // telRING SSOT (Owner 2026-12-02 「설계안과 시안대로 구현」)
  "chat-restrictions": "admin_menu_chat_restrictions",
  "messenger-contacts": "admin_menu_messenger_contacts",

  // Trade family extras (Cut B) · 거래 Admin 설계 v2 §B-2
  "trade-users": "admin_menu_trade_members",
  "trade-audit": "admin_menu_trade_audit",
  "trade-restrictions": "admin_menu_trade_restrictions",
  "trade-appeals": "admin_menu_trade_appeals",
  "trade-promotions": "admin_menu_trade_promotions",
  "trade-points": "admin_menu_trade_points",
  // 어드민 감사 6단계: 마켓 충전 신청 범위판 — 화면 제목(정보 공유와 같은 부품)과 같은 「충전 신청」
  "trade-point-charges": "admin_menu_community_point_charges",
  "trade-support": "admin_menu_trade_support",
  "trade-regions": "admin_menu_trade_regions",
  "trade-showcase": "admin_menu_trade_showcase",
  "trade-section-ops": "admin_menu_trade_section_ops",
  "trade-section-moderation": "admin_menu_trade_section_moderation",
  "trade-section-goods": "admin_menu_trade_section_goods",
  "trade-section-deals": "admin_menu_trade_section_deals",
  "trade-section-chat": "admin_menu_trade_section_chat",
  "trade-section-members": "admin_menu_trade_section_members",
  "trade-section-promotion": "admin_menu_trade_section_ad_promo",
  "trade-section-points": "admin_menu_trade_section_points",
  "trade-section-support": "admin_menu_trade_section_support",
  "trade-section-settings": "admin_menu_trade_section_settings",
  "trade-section-records": "admin_menu_trade_section_records",

  // Ads / Growth-rec
  "ads-applications": "admin_menu_ads_applications",
  "ads-paid": "admin_menu_ads_paid_legacy",
  "ads-feed": "admin_menu_ads_feed",
  "ads-feed-applications": "admin_menu_ads_feed_applications",
  "ads-feed-products": "admin_menu_ads_feed_products",
  "ads-legacy": "admin_menu_ads_legacy",
  "ads-products": "admin_menu_ads_products",
  "ads-post-ads": "admin_menu_ads_posts",
  "ads-benefits": "admin_menu_ads_benefits",
  "ads-policy": "admin_menu_ads_policy",
  "ads-home-feed": "admin_menu_ads_home_feed",
  "ads-recommendation": "admin_menu_ads_recommendation",
  "ads-banners": "admin_menu_ads_banners",
  "ads-platform-popup": "admin_menu_ads_platform_popup",
  "ads-platform-events": "admin_menu_ads_platform_events",
  "ads-event-owner-requests": "admin_menu_ads_event_owner_requests",

  // App Config
  "settings-general": "admin_menu_settings_general",
  "settings-startup": "admin_menu_settings_startup_group",
  "settings-auth": "admin_menu_settings_auth",
  "settings-notifications": "admin_menu_settings_notifications",
  "menu-main-bottom-nav": "admin_menu_main_bottom_nav",
  "menu-home-layout": "admin_menu_home_layout",
  "app-categories": "admin_menu_categories",
  "app-meta": "admin_menu_app_meta",
  "my-banners": "admin_menu_my_banners",

  // Platform Ops
  manage: "admin_menu_manage",
  "manage-experiments": "admin_menu_manage_experiments",
  "manage-knowledge": "admin_menu_manage_knowledge",
  "manage-eval": "admin_menu_manage_eval",
  "system-release": "admin_menu_dev_release",
  "system-manage": "admin_menu_dev_system",
  "system-prelaunch-reset": "admin_menu_data_reset",
  "system-audit": "admin_menu_dev_audit",
  "ops-docs-chat": "admin_menu_docs_chat",
};

function resolveAdminMenuTitleKey(itemKey: string): MessageKey | undefined {
  return (
    ADMIN_MENU_TITLE_KEY_BY_ITEM_KEY[itemKey] ??
    (`admin_menu_${itemKey.replace(/-/g, "_")}` as MessageKey)
  );
}

function attachAdminMenuTitleKeys(items: AdminMenuItem[]): AdminMenuItem[] {
  return items.map((item) => ({
    ...item,
    titleKey: item.titleKey ?? resolveAdminMenuTitleKey(item.key),
    children: item.children?.length ? attachAdminMenuTitleKeys(item.children) : undefined,
  }));
}

/**
 * CUT J workspace SSOT — 어드민 감사 4단계 (§1-2): DIBAY 공통 7 → 서비스 4
 * DASHBOARD / MEMBERS / FINANCE / ADS / SUPPORT / NOTIFICATIONS / SYSTEM |
 * DELIVERY / TRADE / COMMUNITY / MESSENGER
 */
export const adminMenu: AdminMenuItem[] = attachAdminMenuTitleKeys([
  // ── DASHBOARD ──────────────────────────────────
  {
    key: "dashboard",
    title: "",
    path: "/admin",
    status: "done",
  },

  // ── MEMBERS (J-AMD-1 · J-AMD-5) ────────────────
  {
    key: "members",
    title: "",
    status: "done",
    // Admin IA R1: 회원 / 신고·제재 / 관리자 섹션 (leaf key·경로 불변)
    children: [
      {
        key: "members-section-accounts",
        title: "",
        status: "done",
        children: [
          { key: "users", title: "", path: "/admin/users", status: "done" },
          // J-AMD-5: existing member sub-screens exposed as leaves (pages already exist).
          {
            key: "users-phone-verification",
            title: "",
            path: "/admin/users/phone-verification",
            status: "done",
          },
          {
            key: "users-deletion-requests",
            title: "",
            path: "/admin/users/deletion-requests",
            status: "done",
          },
          // 감사 v3 결정 3 (Owner 2026-12-02): CREW REP 정책 안내 — 설정관리 탭에서 회원·권한으로 (읽기 전용 · 모든 관리자)
          {
            key: "users-crew-rep-policy",
            title: "",
            path: "/admin/users/crew-rep-policy",
            status: "done",
          },
          // Admin IA R1 (J-6): 메뉴 밖이던 회원 혜택 — 고객 마이페이지 혜택(`/api/me/benefits`)이 읽는 실사용 화면
          {
            key: "member-benefits",
            title: "",
            path: "/admin/member-benefits",
            matchPaths: ["/admin/member-benefits/"],
            status: "done",
          },
        ],
      },
      {
        key: "members-section-moderation",
        title: "",
        status: "done",
        children: [
          { key: "global-reports", title: "", path: "/admin/reports", status: "done" },
          { key: "reports-logs", title: "", path: "/admin/reports/log", status: "done" },
        ],
      },
      {
        key: "members-section-admins",
        title: "",
        status: "done",
        children: [
          // 어드민 감사 2단계 PM4 (2026-12-03): 감사 기록(이전·이후 값) — API 가 requireSuperAdmin 이라 최고관리자 전용.
          { key: "audit-logs", title: "", path: "/admin/audit-logs", status: "done", roles: ["master"] },
          // J-AMD-5 (F3): 관리자 계정·권한 — 조회·변경 API 가 requireSuperAdmin 이라 최고관리자 전용.
          { key: "admin-staff", title: "", path: "/admin/staff", status: "done", roles: ["master"] },
        ],
      },
    ],
  },

  // ── FINANCE ────────────────────────────────────
  // B7: B4 Control Plane root first → Point specialists → Store Coin ledger.
  // B3 Statement stays contextual (storeId query), not a primary sidebar leaf.
  {
    key: "finance",
    title: "",
    children: [
      {
        key: "store-finance-admin",
        title: "",
        path: "/admin/finance",
        status: "done",
      },
      {
        key: "finance-member-point",
        title: "",
        status: "done",
        children: [
          // 광고 설계 v4 7-18 (2026-12-01): 회원 포인트 충전 처리 = 광고·배너 › 충전 승인 한 곳 (옛 주소 /admin/point-charges 는 넘김)
          { key: "points-ledger", title: "", path: "/admin/points/ledger", status: "done" },
          { key: "points-plans", title: "", path: "/admin/point-plans", status: "done" },
          { key: "points-policy", title: "", path: "/admin/point-policies", status: "done" },
          { key: "points-execute", title: "", path: "/admin/point-executions", status: "done" },
          { key: "points-expire", title: "", path: "/admin/points/expire", status: "done" },
          { key: "apple-iap", title: "", path: "/admin/apple-iap", roles: ["master"], status: "done" },
        ],
      },
      {
        key: "finance-store-currency",
        title: "",
        status: "done",
        children: [
          {
            key: "finance-transactions",
            title: "",
            path: "/admin/finance/transactions",
            status: "done",
          },
          {
            key: "finance-stores",
            title: "",
            path: "/admin/finance/stores",
            status: "done",
          },
          {
            key: "finance-orders",
            title: "",
            path: "/admin/finance/orders",
            status: "done",
          },
          {
            key: "store-point-ledger-admin",
            title: "",
            path: "/admin/finance/transactions?wallet=COIN",
            // Legacy AST-002 path still redirects here — keep finance workspace match.
            matchPaths: ["/admin/store-point-ledger"],
            status: "done",
          },
          {
            key: "finance-cash",
            title: "",
            path: "/admin/finance/transactions?wallet=CASH",
            status: "done",
          },
          {
            key: "finance-outstanding",
            title: "",
            path: "/admin/finance/outstanding",
            status: "done",
          },
          {
            key: "finance-ads",
            title: "",
            path: "/admin/finance/ads",
            status: "done",
          },
          {
            key: "finance-withdrawals",
            title: "",
            // 감사 3단계 DB9: 배지 = 출금 요청(REQUESTED) → 메뉴도 같은 상태 거름으로 연다 (목록 기본은 전체, 「전체」 선택 유지)
            path: "/admin/finance/withdrawals?status=REQUESTED",
            matchPaths: ["/admin/finance/withdrawals"],
            status: "done",
          },
          {
            key: "finance-settings",
            title: "",
            path: "/admin/finance/settings",
            status: "done",
          },
        ],
      },
    ],
  },

  // ── ADS — 광고 어드민 통합 (Owner 「권장안대로 승인」 2026-12-01 · 설계 docs/audit/ads-contract-redesign-2026-11-30/plan.html v3 §4) ──
  // 광고 10개 메뉴 + (어드민 감사 4단계) 이벤트·앱 진입 묶음. 쿠폰·상품권·매장 노출은 배달·매장 › 광고·홍보.
  // 옛 목록 주소는 새 화면으로 넘기고(redirect), 종류별 편집 상세는 「전체 광고」 소속으로 강조한다(광고 상세 「자세히 편집」).
  {
    key: "ads",
    title: "",
    children: [
      {
        key: "ads-advertising-workspace",
        title: "",
        path: "/admin/advertising",
        exactPath: true,
        status: "done",
      },
      {
        key: "ads-console-all",
        title: "",
        path: "/admin/advertising/ads",
        matchPaths: [
          "/admin/feed-ads/",
          "/admin/delivery-ads/",
          "/admin/platform-popup/",
          "/admin/ptr-reveal-ads/",
          "/admin/my/banners/",
          "/admin/platform-promotion/intro",
          "/admin/promoted-items",
        ],
        status: "done",
      },
      {
        key: "ads-console-approvals",
        title: "",
        path: "/admin/advertising/approvals",
        matchPaths: ["/admin/feed-ad-requests/", "/admin/platform-popup/requests", "/admin/ad-applications/"],
        status: "done",
      },
      {
        key: "ads-console-new",
        title: "",
        path: "/admin/advertising/new",
        matchPaths: ["/admin/advertising/direct", "/admin/feed-ads/new", "/admin/my/banners/create", "/admin/delivery-ads/first-party/new"],
        status: "done",
      },
      {
        key: "ads-authority-products",
        title: "",
        path: "/admin/advertising/products",
        matchPaths: ["/admin/feed-ad-products", "/admin/delivery-ads/commercial-settings", "/admin/trade-ad-policies", "/admin/delivery-ads/partner"],
        status: "done",
      },
      {
        key: "ads-authority-placements",
        title: "",
        path: "/admin/advertising/placements",
        matchPaths: ["/admin/delivery-ads/inventory", "/admin/delivery-ads/inventory#placement-map", "/admin/advertising/lounge-slots"],
        status: "done",
      },
      {
        key: "ads-console-sanctions",
        title: "",
        path: "/admin/advertising/sanctions",
        status: "done",
      },
      {
        key: "ads-console-payments",
        title: "",
        path: "/admin/advertising/payments",
        status: "done",
      },
      {
        // 충전 승인 — 회원 포인트 충전 · 매장 Cash 충전 (이름 통일)
        key: "ads-authority-charge-inquiry",
        title: "",
        path: "/admin/advertising/charges",
        matchPaths: [
          "/admin/delivery-ads/cash-charges",
          "/admin/point-charges",
          "/admin/point-charges/",
          // 6단계: /admin/trade/point-charges 는 마켓 › 충전 신청 범위판 메뉴가 연다 (여기 두면 광고 탭이 이김)
        ],
        status: "done",
      },
      {
        key: "ads-authority-history",
        title: "",
        path: "/admin/advertising/history",
        status: "done",
      },
      // 어드민 감사 4단계 (§1-3 · 2026-12-03): 「프로모션」 탭 삭제 — 플랫폼 캠페인(이벤트·사장님 이벤트 신청)과 앱 진입은 광고·이벤트로 이동.
      // 키·주소 불변. 옛 프로모션 홈(/admin/platform-promotion)은 이 탭 첫 화면(/admin/advertising)으로 넘긴다 (lib/admin/admin-menu-legacy-redirects.ts).
      {
        key: "ads-section-events",
        title: "",
        status: "done",
        children: [
          {
            key: "promotion-events",
            title: "",
            path: "/admin/platform-events",
            matchPaths: ["/admin/platform-events/", "/admin/platform-events/new"],
            status: "done",
          },
          {
            key: "promotion-owner-requests",
            title: "",
            path: "/admin/platform-event-owner-requests",
            matchPaths: ["/admin/platform-event-owner-requests/"],
            status: "done",
          },
        ],
      },
      {
        // 앱 진입 어드민 v3 §A (2026-11-17) 「앱 진입」 묶음 — OS 시작 화면(광고 아님)·한눈에 보기. 인트로·팝업은 광고 종류라 전체 광고.
        key: "ads-section-startup",
        title: "",
        status: "done",
        children: [
          {
            key: "ads-entry-overview",
            title: "",
            path: "/admin/platform-promotion/entry",
            status: "done",
          },
          {
            key: "ads-startup-os",
            title: "",
            path: "/admin/platform-promotion/os-start",
            matchPaths: ["/admin/settings/startup-config"],
            status: "done",
          },
        ],
      },
    ],
  },

  // ── SUPPORT ────────────────────────────────────
  // B7: B6 Control Plane → archive.
  // J-AMD-3: /admin/store-inquiries is a primary leaf under delivery › 매장 (not support).
  // 어드민 감사 4단계 NS10 (2026-12-03): 매장 문의 사본(`/admin/support?view=store_inquiries`) 메뉴 삭제 → 배달·매장 › 매장 문의로 이동.
  // 어드민 감사 4단계 (§1-3): 받은 알림(관리자 알림함)은 알림 탭으로 이동.
  {
    key: "support",
    title: "",
    children: [
      {
        key: "cp-support-center",
        title: "",
        path: "/admin/support",
        status: "done",
      },
      // 재감사 G-07 (Owner 승인 2026-10-30): 중앙 이의신청(전 도메인) — 같은 관제 화면의 보기
      { key: "cp-support-appeals", title: "", path: "/admin/support?type=appeal", status: "done" },
      {
        key: "cp-support-archive",
        title: "",
        path: "/admin/support/archive",
        status: "done",
      },
      // 고객센터 접수형 3단계 (Owner 2026-11-10) — 문의 유형 이름·순서·노출
      {
        key: "cp-support-categories",
        title: "",
        path: "/admin/support/categories",
        status: "done",
      },
    ],
  },

  // ── NOTIFICATIONS ──────────────────────────────
  // 어드민 감사 4단계 (§1-3): 알림 보내기 → 받은 알림(관리자, ← 고객센터) → 발송 내역 · 자동 알림 · 알림음 → 회원 기기.
  {
    key: "notifications",
    title: "",
    children: [
      {
        key: "cp-notification-engine",
        title: "",
        path: "/admin/notifications",
        // J-AMD-5: former promotion 「알림」 link hub (URL kept, no separate leaf).
        matchPaths: ["/admin/platform-promotion/notifications"],
        status: "done",
      },
      // R13 — Admin notification inbox (admin_notifications). ≠ Action Queue bell. (← 고객센터, 어드민 감사 4단계)
      // 탭 첫 화면(B7-14 = 알림 보내기)은 그대로 두려고 두 번째 자리.
      {
        key: "admin-inbox",
        title: "",
        path: "/admin/inbox",
        status: "done",
      },
      // 알림 감사 2026-12-02 1단계 (Owner 「1단계 진행」): 발송 내역 · 자동 알림 현황 추가, 알림음 주소를 알림 아래로
      // (옛 /admin/settings/notifications 는 시스템 「설정관리」 접두에 걸려 위쪽 메뉴가 시스템으로 바뀜 — 감사 2-1).
      { key: "notifications-history", title: "", path: "/admin/notifications/history", status: "done" },
      { key: "notifications-auto", title: "", path: "/admin/notifications/auto", status: "done" },
      {
        key: "settings-notifications",
        title: "",
        path: "/admin/notifications/sounds",
        status: "done",
      },
      { key: "push-devices", title: "", path: "/admin/push-devices", status: "done" },
    ],
  },

  // ── SYSTEM ─────────────────────────────────────
  // 어드민 감사 4단계 (§1-3 · 2026-12-03): 처리 대기 현황 · 운영 상태 → 앱 설정(일반·로그인·앱 버전·하단 탭·홈 구성) →
  // 앱 콘텐츠(공지·약관·사업자 정보) → 자료(최고관리자: 보관 기록·데이터 초기화) → 출시 점검. 키·주소 불변.
  {
    key: "system",
    title: "",
    children: [
      // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 「전체 처리 대기함」 한 곳 —
      // 고객지원 쪽 같은 카드 화면(/admin/order-notifications)은 이 화면으로 이동 · 종 목적지(#action-queue) 그대로.
      {
        key: "cp-dashboard",
        title: "",
        path: "/admin/customer-platform",
        matchPaths: ["/admin/order-notifications"],
        status: "done",
      },
      {
        key: "runtime-health",
        title: "",
        path: "/admin/runtime-health",
        roles: ["master"],
        status: "done",
      },
      {
        key: "system-section-app-settings",
        title: "",
        status: "done",
        children: [
          { key: "settings-general", title: "", path: "/admin/settings", status: "done" },
          { key: "settings-auth", title: "", path: "/admin/settings/auth", status: "done" },
          // 2026-10-30 Owner: 앱 버전·업데이트 설정은 사이드바에 노출 (강제 업데이트 켜기/끄기).
          { key: "app-meta", title: "", path: "/admin/app/meta", status: "done" },
          // ← 프로모션 › 앱 화면 구성 (어드민 감사 4단계)
          {
            key: "menu-main-bottom-nav",
            title: "",
            path: "/admin/menus/main-bottom-nav",
            status: "done",
          },
          {
            key: "menu-home-layout",
            title: "",
            path: "/admin/menus/home-layout",
            status: "done",
          },
        ],
      },
      {
        // J-AMD-5 「공통 콘텐츠」 — 어드민 감사 4단계: 프로모션 → 시스템
        key: "cp-content",
        title: "",
        status: "partial",
        children: [
          { key: "cp-notice", title: "", path: "/admin/app/notices", status: "done" },
          // 플랫폼 감사 v3 §7 (2026-12-02): FAQ 메뉴 정의 삭제 — 계약 「FAQ ABSENT LOCK」 (화면·표 0)
          { key: "cp-legal", title: "", path: "/admin/app/legal", status: "done" },
          { key: "cp-business", title: "", path: "/admin/app/business", status: "done" },
        ],
      },
      {
        // 자료 (최고관리자) — 보관 기록은 재무 「보관 기록」 탭에서 이동 (주소·API·권한 그대로: requireSuperAdmin)
        key: "system-section-data",
        title: "",
        roles: ["master"],
        status: "done",
        children: [
          {
            key: "system-data-archive",
            title: "",
            path: "/admin/finance/archive",
            roles: ["master"],
            status: "done",
          },
          // 어드민 감사 8단계 R1 — 운영 기록 표 보관 기간·자동 정리 결과 (최고관리자, API requireSuperAdmin)
          {
            key: "system-data-retention",
            title: "",
            path: "/admin/system/data-retention",
            roles: ["master"],
            status: "done",
          },
          {
            key: "system-prelaunch-reset",
            title: "",
            path: "/admin/system/data-reset",
            matchPaths: ["/admin/system/data-reset", "/admin/prelaunch-reset"],
            roles: ["master"],
            status: "done",
          },
        ],
      },
      // 어드민 감사 4단계 (§1-3): 출시 점검 = 시스템 (← 배달·매장 › 현장). key·경로 불변, 최고관리자 전용.
      {
        key: "delivery-release-gate",
        title: "",
        path: "/admin/delivery-release-gate",
        roles: ["master"],
        status: "done",
      },
    ],
  },

  // ── DELIVERY ───────────────────────────────────
  // J-AMD-3 (Owner-approved A-1): operator-task sections —
  // 매장 → 주문 → 배달 현장 → 수수료·정산 → 혜택·프로모션 → 매장 홈 화면 구성 → 배달 설정.
  // Developer tools (runtime-health · delivery-release-gate) live under system (J-AMD-5: flat, master-only).
  // Global pending-work queue (delivery-order-notifications) lives under support.
  // delivery-ads primary ownership remains ads workspace (B5).
  {
    key: "delivery",
    title: "",
    children: [
      { key: "delivery-dashboard", title: "", path: "/admin/delivery", status: "done" },
      {
        key: "delivery-section-stores",
        title: "",
        status: "done",
        children: [
          { key: "stores-commerce", title: "", path: "/admin/stores", status: "done" },
          // 매장 입점·수수료 계약 목록 (설계 v2 §4-5, 2026-11-10)
          { key: "store-partner-agreements", title: "", path: "/admin/stores/partner-agreements", status: "done" },
          // 매장 사장님 전용 운영 공지 (설계 v3.2 §3-4, 2026-11-10) — 「앱 공지」 의 보는 사람 선택에서 독립 메뉴로
          { key: "store-owner-notices", title: "", path: "/admin/stores/owner-notices", status: "done" },
          { key: "business-shops", title: "", path: "/admin/business", status: "done" },
          {
            key: "store-products-admin",
            title: "",
            path: "/admin/store-products",
            status: "partial",
          },
          {
            key: "store-inquiries-admin",
            title: "",
            path: "/admin/store-inquiries",
            status: "done",
          },
          {
            key: "store-reports-admin",
            title: "",
            path: "/admin/store-reports",
            status: "partial",
          },
          {
            key: "store-reviews-admin",
            title: "",
            path: "/admin/store-reviews",
            status: "partial",
          },
        ],
      },
      {
        key: "delivery-orders",
        title: "",
        status: "done",
        children: [
          {
            key: "delivery-orders-list",
            title: "",
            path: "/admin/stores/orders",
            matchPaths: ["/admin/delivery-orders"],
            status: "done",
          },
          {
            key: "delivery-orders-action-queue",
            title: "",
            // 감사 N-1 — 사이드바 숫자(최근 7일)와 같은 기간으로 연다 = 대기열 레지스트리 listHref 와 같은 주소
            path: "/admin/store-orders?queue=admin_attention&period=last_7_days",
            // 기간·대기열을 바꾼 주소(쿼리 없음 포함)도 같은 메뉴로 강조
            matchPaths: ["/admin/store-orders"],
            status: "partial",
          },
          {
            key: "delivery-orders-cancel",
            title: "",
            path: "/admin/stores/orders/cancellations",
            status: "done",
          },
          {
            key: "delivery-orders-refund",
            title: "",
            path: "/admin/stores/orders/refunds",
            status: "done",
          },
          {
            key: "delivery-orders-logs",
            title: "",
            path: "/admin/stores/orders/logs",
            status: "done",
          },
          // DIPICK 어드민 감사 v2 주문-4 (Owner 「남은 결함 진행」 2026-12-02): 주문한 고객 목록 → 고객별 주문
          {
            key: "delivery-order-buyers",
            title: "",
            path: "/admin/stores/orders/buyers",
            matchPaths: ["/admin/stores/orders/by-buyer"],
            status: "done",
          },
          // 어드민 감사 4단계 G9 (2026-12-03): 주문 채팅 목록 하나 = 채팅방 목록의 배달 주문 거름 (옛 direct 주문 방 포함).
          // 옛 주소 /admin/order-chats · /admin/chats/business 는 이 주소로 넘긴다. telRING 쪽 진입도 이 주소 → 배달·매장 탭·이 메뉴 강조.
          {
            key: "delivery-order-chats",
            title: "",
            path: "/admin/chats?type=store_order",
            matchPaths: ["/admin/order-chats", "/admin/chats/business", "/admin/order-chats?from=messenger"],
            status: "done",
          },
        ],
      },
      {
        key: "delivery-section-field",
        title: "",
        status: "done",
        children: [
          { key: "delivery-ops-console", title: "", path: "/admin/ops-console", status: "done" },
          {
            key: "delivery-operations-stats",
            title: "",
            path: "/admin/delivery-operations",
            status: "done",
          },
          { key: "delivery-riders-ops", title: "", path: "/admin/delivery-riders", status: "done" },
          {
            key: "delivery-operation-alerts",
            title: "",
            path: "/admin/delivery-alerts",
            status: "done",
          },
          {
            key: "delivery-auto-actions",
            title: "",
            path: "/admin/delivery-auto-actions",
            status: "done",
          },
          // 어드민 감사 4단계 (§1-3 · 2026-12-03): 배달 출시 점검 → 시스템 › 출시 점검 (12-01 「DIPICK 한 곳」 결정을 4단계 설계가 대체)
        ],
      },
      // 어드민 감사 4단계 (§1-3): 광고·홍보 — 쿠폰·상품권·매장 노출 (← 프로모션). key·경로·권한 불변.
      {
        key: "delivery-section-ad-promo",
        title: "",
        status: "done",
        children: [
          // 어드민 감사 6단계 (§1-3 · §5-6 G11): 배달 광고 범위판 — 공통 광고 부품 + lockedDomain="delivery" (같은 API · 배달 행만 · 서버도 범위 고정)
          { key: "delivery-ads-ledger", title: "", path: "/admin/delivery/ads", status: "done" },
          { key: "delivery-ads-approvals", title: "", path: "/admin/delivery/ads/approvals", status: "done" },
          { key: "delivery-ads-placements", title: "", path: "/admin/delivery/ads/placements", status: "done" },
          { key: "delivery-ads-products", title: "", path: "/admin/delivery/ads/products", status: "done" },
          { key: "delivery-ads-new", title: "", path: "/admin/delivery/ads/new", status: "done" },
          { key: "store-coupon-control-center", title: "", path: "/admin/store-coupon-control", status: "done" },
          { key: "gift-certificates", title: "", path: "/admin/gift-certificates", status: "done" },
          { key: "store-promo-control", title: "", path: "/admin/store-discovery", status: "done" },
        ],
      },
      {
        key: "delivery-section-fees",
        title: "",
        status: "done",
        children: [
          {
            key: "store-fee-policies-admin",
            title: "",
            path: "/admin/store-fee-policies",
            status: "done",
          },
          // DIPICK 어드민 감사 v2 §9 (Owner 「구현 승인」 2026-12-02): 이벤트 기간 수수료 무료·감면 — 수수료 정책 3번째 탭을 단독 메뉴로
          {
            key: "store-fee-reliefs-admin",
            title: "",
            path: "/admin/store-fee-reliefs",
            status: "done",
          },
          {
            key: "store-settlements-admin",
            title: "",
            path: "/admin/store-settlements",
            status: "partial",
          },
        ],
      },
      {
        key: "delivery-section-home-layout",
        title: "",
        status: "done",
        children: [
          {
            key: "delivery-screens",
            title: "",
            path: "/admin/delivery-screens",
            /** 흡수된 옛 화면에서도 사이드바는 이 메뉴를 강조 */
            matchPaths: [
              "/admin/stores-home-shelves",
              "/admin/stores-category-policy",
              "/admin/stores/application-settings?menu=stores",
            ],
            status: "done",
          },
          /** 고객 메뉴(상단 탭·아이콘·매장 지정)는 「배달 화면 구성」과 분리된 단독 화면 */
          {
            key: "delivery-menus",
            title: "",
            path: "/admin/delivery-menus",
            status: "done",
          },
          {
            key: "stores-home-shelves",
            title: "",
            /** 5-G — 「배달 화면 구성」 탭으로 흡수. URL·키 유지, 사이드바에서만 숨김 */
            sidebarPublic: false,
            path: "/admin/stores-home-shelves",
            status: "done",
          },
          {
            key: "stores-industries-management",
            title: "",
            /** 5-G — 「배달 화면 구성」 탭으로 흡수. URL·키 유지, 사이드바에서만 숨김 */
            sidebarPublic: false,
            status: "done",
            children: [
              {
                key: "stores-industry-primary",
                title: "",
                path: "/admin/stores/application-settings?menu=stores&focus=category",
                status: "done",
              },
              {
                key: "stores-industry-secondary",
                title: "",
                path: "/admin/stores/application-settings?menu=stores&focus=topic",
                status: "done",
              },
            ],
          },
          {
            key: "stores-browse-policy",
            title: "",
            /** 5-G — 「배달 화면 구성」 탭으로 흡수. URL·키 유지, 사이드바에서만 숨김 */
            sidebarPublic: false,
            path: "/admin/stores-category-policy",
            matchPaths: [
              "/admin/stores-category-policy?tier=primary",
              "/admin/stores-category-policy?tier=secondary",
            ],
            status: "done",
          },
          {
            key: "delivery-bottom-nav",
            title: "",
            /**
             * DIPICK 감사 v2 연동-1 (Owner 「권장안대로 진행」 2026-12-02): 고객 앱 배달 하단은 플랫폼 운영 › 메뉴 관리의
             * 하단 메뉴를 쓴다(이 표를 읽는 고객 화면 0). 효과 없는 메뉴라 사이드바에서 숨기고 주소는 메뉴 관리로 이동. 코드·표 보존.
             */
            sidebarPublic: false,
            path: "/admin/stores/bottom-nav",
            matchPaths: ["/admin/delivery/bottom-nav"],
            status: "done",
          },
        ],
      },
      {
        key: "delivery-section-records",
        title: "",
        status: "done",
        children: [
          {
            key: "store-payment-events-admin",
            title: "",
            path: "/admin/store-payment-events",
            status: "partial",
          },
        ],
      },
      {
        key: "delivery-section-settings",
        title: "",
        status: "done",
        children: [
          { key: "delivery-distance", title: "", path: "/admin/delivery-distance", status: "done" },
          // DIPICK 어드민 감사 v2 연동-2: 예상 배달 시간 기준(매장 입력 / Google) — 숨은 화면에만 있던 설정
          {
            key: "delivery-ride-time",
            title: "",
            path: "/admin/stores/application-settings?menu=ride",
            status: "done",
          },
          {
            key: "store-settings-alerts",
            title: "",
            path: "/admin/stores/application-settings?menu=alerts",
            matchPaths: ["/admin/stores/application-settings"],
            status: "done",
          },
          {
            key: "commerce-settings-admin",
            title: "",
            path: "/admin/commerce-settings",
            status: "partial",
          },
        ],
      },
    ],
  },

  // ── TRADE ──────────────────────────────────────
  // 마켓 재감사 v2 §5-2 (Owner 「구현 승인」 2026-12-02): 10 묶음 · 16 메뉴 — 운영 현황 → 거래 물품 → 거래 → 거래 채팅 →
  // 신고·제재 → 회원 → 포인트 → 문의 → 운영 설정 → 기록. 기존 URL 유지, 예전 경로는 matchPaths 로 같은 메뉴를 강조한다.
  // M-1: 메신저 「채팅방 › 마켓」(/admin/chats?type=trade) 중복 삭제 → 「거래 채팅방」 한 곳. 채팅 신고 메뉴 → 거래 신고 「거래 채팅」 탭.
  {
    key: "trade",
    title: "",
    children: [
      {
        key: "trade-section-ops",
        title: "",
        status: "done",
        children: [{ key: "trade-hub", title: "", path: "/admin/trade", status: "done" }],
      },
      {
        key: "trade-section-goods",
        title: "",
        status: "done",
        children: [
          {
            key: "posts-management",
            title: "",
            path: "/admin/posts-management",
            matchPaths: ["/admin/products"],
            status: "done",
          },
          {
            key: "menu-trade",
            title: "",
            path: "/admin/menus/trade",
            matchPaths: ["/admin/categories"],
            status: "done",
          },
        ],
      },
      {
        key: "trade-section-deals",
        title: "",
        status: "done",
        children: [
          {
            key: "chat-trade-flow",
            title: "",
            path: "/admin/trade-flow",
            matchPaths: ["/admin/chats/trade-complete", "/admin/trade-flow?panel=complete"],
            status: "done",
          },
          { key: "reviews-trade", title: "", path: "/admin/reviews", status: "done" },
        ],
      },
      {
        key: "trade-section-chat",
        title: "",
        status: "done",
        children: [
          {
            key: "chat-trade",
            title: "",
            path: "/admin/chats/trade",
            // 옛 메신저 「마켓」 메뉴 주소·예전 북마크 `?from=messenger`·레거시 거래 기록 (M-1 — 메신저 중복 메뉴 삭제)
            matchPaths: ["/admin/chats?type=trade", "/admin/chats/trade?from=messenger", "/admin/chats/trade-legacy"],
            status: "done",
          },
        ],
      },
      {
        key: "trade-section-moderation",
        title: "",
        status: "done",
        children: [
          {
            key: "reports-posts",
            title: "",
            path: "/admin/trade/reports",
            // 옛 「채팅 신고」 메뉴 주소 — 지금은 거래 신고 「거래 채팅」 탭 (R-2)
            matchPaths: ["/admin/reports?domain=trade", "/admin/chats/reported?domain=trade"],
            status: "done",
          },
          { key: "trade-restrictions", title: "", path: "/admin/trade/restrictions", status: "done" },
          { key: "trade-appeals", title: "", path: "/admin/trade/support?type=appeal", status: "done" },
        ],
      },
      {
        key: "trade-section-members",
        title: "",
        status: "done",
        children: [
          {
            key: "trade-users",
            title: "",
            path: "/admin/trade/members",
            matchPaths: ["/admin/users?from=trade"],
            status: "done",
          },
        ],
      },
      // 어드민 감사 6단계 (§1-3 · §5-6 G11 · §9 결정 1): 광고·홍보 — 정보 공유와 같은 범위판(공통 광고 부품 + lockedDomain="trade").
      // 광고 설계 v4 「도메인 광고 별칭 삭제」는 별칭(전체 광고 거른 링크)에 대한 것 — 범위판은 서비스 단독 운영 화면이라 결정 1 이 대체.
      {
        key: "trade-section-promotion",
        title: "",
        status: "done",
        children: [
          { key: "trade-ads-ledger", title: "", path: "/admin/trade/ads", status: "done" },
          { key: "trade-ads-approvals", title: "", path: "/admin/trade/ads/approvals", status: "done" },
          { key: "trade-ads-placements", title: "", path: "/admin/trade/ads/placements", status: "done" },
          { key: "trade-ads-products", title: "", path: "/admin/trade/ads/products", status: "done" },
          { key: "trade-ads-new", title: "", path: "/admin/trade/ads/new", status: "done" },
          { key: "trade-events", title: "", path: "/admin/trade/events", status: "done" },
        ],
      },
      {
        key: "trade-section-points",
        title: "",
        status: "done",
        children: [
          { key: "trade-points", title: "", path: "/admin/trade/points", status: "done" },
          // 어드민 감사 6단계: 충전 신청 = 정보 공유와 같은 충전 부품의 마켓 범위판 (마켓 시트에서 시작한 충전 · 처리 = point 키)
          { key: "trade-point-charges", title: "", path: "/admin/trade/point-charges", status: "done" },
        ],
      },
      {
        key: "trade-section-support",
        title: "",
        status: "done",
        children: [{ key: "trade-support", title: "", path: "/admin/trade/support", status: "done" }],
      },
      {
        key: "trade-section-settings",
        title: "",
        status: "done",
        children: [
          { key: "trade-settings", title: "", path: "/admin/trade/settings", status: "done" },
          { key: "trade-regions", title: "", path: "/admin/trade/regions", status: "done" },
          { key: "trade-showcase", title: "", path: "/admin/trade/showcase", status: "done" },
        ],
      },
      {
        key: "trade-section-records",
        title: "",
        status: "done",
        children: [
          {
            key: "trade-audit",
            title: "",
            path: "/admin/trade/audit",
            // M-6: 공용 운영 기록 `/admin/audit-logs?target_type=post` 는 회원·권한 › 운영 기록 메뉴 (마켓에서 강조하지 않음)
            matchPaths: ["/admin/favorites"],
            status: "done",
          },
        ],
      },
    ],
  },

  // ── COMMUNITY ──────────────────────────────────
  // 정보 공유 단독 운영 설계 v2 §5-2 (Owner 「1단계 시작」 2026-12-01, `docs/audit/info-share-admin-ssot-audit-2026-12-01.md`):
  // 작업 공간 이름 = 정보 공유. 정보 공유 업무를 이 작업 공간 안에서 끝낸다 — 운영 현황 → 신고·제재 → 콘텐츠 → 모임 → 회원 →
  // 광고(공통) → 포인트(공통) → 고객지원(공통) → 설정. 「(공통)」 = 공통 작업 공간 원본을 정보 공유로 거른 화면.
  // 신고함 = 정보 공유 신고 + 모임 신고 두 탭(`ReportInboxScopeTabs`). 기존 URL·별칭(/admin/philife/*) 유지.
  {
    key: "community",
    title: "",
    children: [
      {
        key: "community-section-ops",
        title: "",
        status: "done",
        children: [
          { key: "community-home", title: "", path: "/admin/community", matchPaths: ["/admin/philife"], status: "done" },
          { key: "community-stats", title: "", path: "/admin/community/stats", status: "done" },
          { key: "community-audit", title: "", path: "/admin/community/audit", status: "done" },
        ],
      },
      {
        key: "community-section-moderation",
        title: "",
        status: "done",
        children: [
          {
            key: "community-feed-reports",
            title: "",
            path: "/admin/community/reports",
            matchPaths: ["/admin/philife/reports", "/admin/community/moims/reports"],
            fallbackPaths: ["/admin/community/moims/reports"],
            status: "done",
          },
          {
            key: "community-appeals",
            title: "",
            // 정보 공유 어드민 4단계 C10 — 이의신청 판정 화면 (옛 `/admin/community/support?type=appeal` 은 이 화면으로 넘긴다)
            path: "/admin/community/appeals",
            matchPaths: ["/admin/community/support?type=appeal"],
            status: "done",
          },
          {
            key: "community-restrictions",
            title: "",
            path: "/admin/community/restrictions",
            status: "done",
          },
        ],
      },
      {
        key: "community-section-content",
        title: "",
        status: "done",
        children: [
          // 공지·고정 = 게시글 안 탭 (설계 v2 §5-2) — 주소 `/admin/community/notices` 는 유지, 메뉴는 게시글에 묶음
          { key: "community-posts", title: "", path: "/admin/community/posts", matchPaths: ["/admin/community/notices"], status: "done" },
          { key: "community-comments", title: "", path: "/admin/community/comments", status: "done" },
          { key: "community-external-import", title: "", path: "/admin/community/external-import", status: "done" },
        ],
      },
      // 모임 (설계 moim §8 · M5 2026-11-12) — 권한 키 `moim`. 모임 신고는 「신고·제재 › 신고함」의 모임 탭.
      {
        key: "community-section-moim",
        title: "",
        status: "done",
        children: [
          { key: "community-moims", title: "", path: "/admin/community/moims", status: "done" },
          { key: "community-moim-host-requests", title: "", path: "/admin/community/moims/host-requests", status: "done" },
          { key: "community-moim-sanctions", title: "", path: "/admin/community/moims/sanctions", status: "done" },
          { key: "community-moim-categories", title: "", path: "/admin/community/moims/categories", status: "done" },
          { key: "community-moim-policies", title: "", path: "/admin/community/moims/policies", status: "done" },
        ],
      },
      {
        key: "community-section-members",
        title: "",
        status: "done",
        children: [{ key: "community-members", title: "", path: "/admin/community/members", status: "done" }],
      },
      // 광고 (공통) — 범위판: 광고·배너 원본과 같은 부품·API, 정보 공유 고정, 주소는 정보 공유 아래 (설계 v2 §5-1·§5-2 · Owner 2026-12-02 「정보 공유에서도, 공통에서도 관리」)
      {
        key: "community-section-promotion",
        title: "",
        status: "done",
        children: [
          { key: "community-ads-ledger", title: "", path: "/admin/community/ads", status: "done" },
          { key: "community-ads-approvals", title: "", path: "/admin/community/ads/approvals", status: "done" },
          { key: "community-ads-placements", title: "", path: "/admin/community/ads/placements", status: "done" },
          { key: "community-ads-products", title: "", path: "/admin/community/ads/products", status: "done" },
          { key: "community-events", title: "", path: "/admin/community/events", status: "done" },
          { key: "community-ads-new", title: "", path: "/admin/community/ads/new", status: "done" },
        ],
      },
      {
        key: "community-section-promo-point",
        title: "",
        status: "done",
        children: [
          { key: "community-points", title: "", path: "/admin/community/points", status: "done" },
          { key: "community-point-charges", title: "", path: "/admin/community/point-charges", status: "done" },
          { key: "community-point-policies", title: "", path: "/admin/community/point-policies", status: "done" },
        ],
      },
      // 고객지원 (공통) — 범위판: 문의 목록 + 상세 시트(답변·처리 완료)
      {
        key: "community-section-support",
        title: "",
        status: "done",
        children: [{ key: "community-support", title: "", path: "/admin/community/support", status: "done" }],
      },
      // 알림 (공통) — 범위판 (설계 v2 §5-2 · 시안 §4-9)
      {
        key: "community-section-notifications",
        title: "",
        status: "done",
        children: [
          { key: "community-notifications-new", title: "", path: "/admin/community/notifications/new", status: "done" },
          { key: "community-notifications-sent", title: "", path: "/admin/community/notifications", status: "done" },
          { key: "community-notifications-templates", title: "", path: "/admin/community/notifications/templates", status: "done" },
        ],
      },
      {
        key: "community-section-settings",
        title: "",
        status: "done",
        children: [
          {
            key: "community-topics",
            title: "",
            path: "/admin/community/topics",
            matchPaths: ["/admin/philife/topics"],
            status: "done",
          },
          {
            key: "community-sections",
            title: "",
            path: "/admin/community/sections",
            matchPaths: ["/admin/philife/sections"],
            status: "done",
          },
          {
            key: "community-feed-settings",
            title: "",
            path: "/admin/community/settings",
            matchPaths: ["/admin/philife/settings"],
            status: "done",
          },
        ],
      },
    ],
  },

  // ── MESSENGER ──────────────────────────────────
  // telRING SSOT (Owner 2026-12-02 「설계안과 시안대로 구현」 · docs/audit/telring-admin-audit-2026-12-02.md §6-1):
  // 대시보드 · 신고·제재(채팅 신고·채팅 이용 제한) · 채팅방(전체·일반 1:1·그룹·배달 주문) · 통화 · 설정·점검.
  // 거래 채팅방은 마켓 › 거래 채팅방 한 곳 (마켓 v2 M-1 · Owner 「권장안으로 진행」). 유형 목록은 `?type=`, 옛 `/general`·`/group` 은 이동만.
  {
    key: "messenger",
    title: "",
    children: [
      { key: "messenger-hub", title: "", path: "/admin/messenger", status: "done" },
      {
        key: "messenger-section-reports",
        title: "",
        children: [
          // 거래 방 신고만 보는 `?domain=trade` 는 마켓 › 거래 신고 「거래 채팅」 탭 (마켓 v2 R-2)
          // 감사 3단계 DB7: 배지 = 메신저 신고(처리 대기 messenger_actionable) → 메뉴도 메신저 신고 거름으로 연다 (listHref 와 같은 주소).
          // 거름 없는 주소·다른 거름도 같은 메뉴로 강조.
          {
            key: "chat-reported",
            title: "",
            path: "/admin/chats/reported?type=messenger",
            matchPaths: ["/admin/chats/reported"],
            status: "done",
          },
          { key: "chat-restrictions", title: "", path: "/admin/chats/restrictions", status: "done" },
        ],
      },
      {
        key: "messenger-section-rooms",
        title: "",
        children: [
          // 방 상세 `/admin/chats/messenger/[id]` 는 `/admin/chats` 접두로 「전체」에 잡힌다.
          { key: "chat-all", title: "", path: "/admin/chats", status: "done" },
          {
            key: "chat-general",
            title: "",
            path: "/admin/chats?type=general_direct",
            matchPaths: ["/admin/chats/general", "/admin/chats/community"],
            status: "done",
          },
          {
            key: "chat-group",
            title: "",
            path: "/admin/chats?type=group",
            matchPaths: ["/admin/chats/group"],
            status: "done",
          },
          // 마켓 재감사 v2 M-1 + Owner 2026-12-02 「권장안으로 진행」: 거래 채팅방은 마켓 › 거래 채팅방 한 곳 (「전체」의 유형 필터로도 본다).
          // 어드민 감사 4단계 G9 (2026-12-03): 배달 주문 채팅방 메뉴도 배달·매장 › 주문 › 주문 채팅 한 곳 (「원래 메뉴 한 곳만」 · 별칭 0).
          // telRING 대시보드 「배달 주문」 칸 등 진입은 같은 주소(/admin/chats?type=store_order)로 그 메뉴를 연다 —
          // 쿼리까지 맞는 배달·매장 메뉴가 telRING 「전체」(/admin/chats)보다 정확해 들어온 탭 기억보다 앞선다(resolveActiveWorkspace).
        ],
      },
      {
        key: "messenger-section-calls",
        title: "",
        children: [
          {
            key: "chat-messenger",
            title: "",
            path: "/admin/chats/calls",
            matchPaths: ["/admin/chats/calls/analysis"],
            status: "done",
          },
        ],
      },
      {
        key: "messenger-section-system",
        title: "",
        children: [
          { key: "messenger-contacts", title: "", path: "/admin/messenger/contacts", status: "done" },
          {
            key: "chat-messenger-perf",
            title: "",
            path: "/admin/chats/messenger-performance",
            status: "done",
          },
          // J-AMD-4: moved from system › ops (same key / path).
          { key: "ops-docs-chat", title: "", path: "/admin/docs/chat", status: "done" },
        ],
      },
    ],
  },

]);

/** path가 있는 모든 노드(클릭 가능한 메뉴 엔트리)를 DFS로 수집 */
/**
 * 메뉴 leaf 경로 목록. 기본은 원래 메뉴(canonical)만 — 별칭 진입점(`entryAlias`)은 같은 화면의 두 번째 입구라
 * 「경로 1개 = 원래 메뉴 1개」 계약에서 뺀다 (재감사 E-8 · Owner 승인: 진입점 복수 허용, 원장·화면은 하나).
 */
export function collectAdminMenuPathEntries(
  items: AdminMenuItem[] = adminMenu,
  opts?: { includeEntryAliases?: boolean }
): { key: string; path: string; entryAlias?: true }[] {
  const out: { key: string; path: string; entryAlias?: true }[] = [];
  function walk(nodes: AdminMenuItem[]) {
    for (const node of nodes) {
      if (node.path && (opts?.includeEntryAliases || !node.entryAlias)) {
        out.push({ key: node.key, path: node.path, entryAlias: node.entryAlias });
      }
      if (node.children?.length) walk(node.children);
    }
  }
  walk(items);
  return out;
}

/**
 * role 기준 메뉴 필터링. 항목/자식의 roles 미지정 시 전체 노출, 지정 시 해당 role만 노출.
 * NOTE: does NOT strip `sidebarPublic: false` — workspace routing / deep-link match
 * must still see ads-legacy paths. Use `filterMenuForPublicSidebar` for nav UI.
 */
export function filterMenuByRole(
  menu: AdminMenuItem[],
  role: AdminMenuRole
): AdminMenuItem[] {
  function filter(items: AdminMenuItem[]): AdminMenuItem[] {
    return items
      .filter((item) => !item.roles?.length || item.roles.includes(role))
      .map((item) => ({
        ...item,
        children: item.children?.length ? filter(item.children) : undefined,
      }))
      .filter((item) => !item.children || item.children.length > 0 || item.path);
  }
  return filter(menu);
}

/**
 * PUBLIC sidebar / workspace nav display — retires `sidebarPublic: false` leaves
 * while keeping them in adminMenu for routing matchPaths / findAdminMenuByKey.
 */
export function filterMenuForPublicSidebar(menu: AdminMenuItem[]): AdminMenuItem[] {
  function filter(items: AdminMenuItem[]): AdminMenuItem[] {
    return items
      .filter((item) => item.sidebarPublic !== false)
      .map((item) => ({
        ...item,
        children: item.children?.length ? filter(item.children) : undefined,
      }))
      .filter((item) => !item.children || item.children.length > 0 || item.path);
  }
  return filter(menu);
}
