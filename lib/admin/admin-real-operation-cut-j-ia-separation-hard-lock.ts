/**
 * DIBAY Admin Real Operation — CUT J DOMAIN / COMMON OPERATION IA SEPARATION
 *
 * Nav SSOT only. No new domain DB / wallet / ads-v2 / support inbox / shell.
 * Gate: `npm run verify:admin-real-operation-cut-j-ia-separation-hard-lock`
 * Doc: `docs/dibay-admin-real-operation-cut-j-ia-separation-hard-lock.md`
 *
 * J-AMD-1: `members` immediately after `dashboard` (Owner-approved; menu implemented).
 * J-AMD-3: Delivery workspace operator-task sections (Owner-approved A-1; menu implemented).
 * J-AMD-4: Chat (messenger) workspace sections (Owner-approved O-C12; menu implemented).
 * J-AMD-5: Common-menu restructure (Owner-approved 2026-10-20, design v4 O-1..O-3; menu implemented).
 * 어드민 감사 4단계 (Owner 「4단계 시작」 2026-12-03 · 감사 §1-2·§1-3·§5-4): 상단 탭 11개 — DIBAY 공통 7 → 서비스 4,
 * 「프로모션」 탭 삭제 (메뉴는 광고·이벤트 · 시스템 · 배달·매장 › 광고·홍보로 이동, 키·주소 불변). `CUT_J_STAGE4_*` 참고.
 */

import { DIBAY_SERVICE_BRAND as B } from "@/lib/brand/dibay-service-brand";

export const ADMIN_REAL_OPERATION_CUT_J_LOCK_ID =
  "dibay-admin-real-operation-cut-j-ia-separation-hard-lock" as const;

export const ADMIN_REAL_OPERATION_CUT_J_LOCKED = true as const;

/**
 * Live-enforced top-level workspace order (must match `adminMenu` keys).
 * J-AMD-1: members after dashboard.
 * 어드민 감사 4단계 §1-2 (2026-12-03): [DIBAY 공통] 대시보드 · 회원 · 재무 · 광고·이벤트 · 고객센터 · 알림 · 시스템 |
 * [서비스] 배달·매장 · 마켓 · 정보 공유 · telRING. 「프로모션」(promotion) 삭제.
 */
export const CUT_J_WORKSPACE_ORDER = [
  "dashboard",
  "members",
  "finance",
  "ads",
  "support",
  "notifications",
  "system",
  "delivery",
  "trade",
  "community",
  "messenger",
] as const;

/** 어드민 감사 4단계 §1-2 — 탭 막대 묶음 (`ADMIN_WORKSPACE_GROUP_BY_ID` 와 같아야 한다) */
export const CUT_J_STAGE4_WORKSPACE_GROUPS = {
  common: ["dashboard", "members", "finance", "ads", "support", "notifications", "system"],
  service: ["delivery", "trade", "community", "messenger"],
} as const;

/** @deprecated Use CUT_J_WORKSPACE_ORDER — kept as alias for J-AMD-1 target docs/tests. */
export const CUT_J_WORKSPACE_ORDER_J_AMD_1 = CUT_J_WORKSPACE_ORDER;

export const CUT_J_J_AMD_1_OWNER_APPROVED = true as const;

export const CUT_J_J_AMD_1_STATUS = "OWNER_APPROVED_IMPLEMENTED" as const;

/** URL-preserving members leaves (J-AMD-1). */
export const CUT_J_J_AMD_1_MEMBERS_LEAVES = [
  { key: "users", path: "/admin/users" },
  { key: "global-reports", path: "/admin/reports" },
  { key: "reports-logs", path: "/admin/reports/log" },
  { key: "audit-logs", path: "/admin/audit-logs" },
] as const;

/** Explicit Owner rejects (do not implement under this amendment). */
export const CUT_J_J_AMD_1_REJECTED = {
  fullWorkspaceReorder_J_AMD_2: true,
  adsPromotionSingleParent_B_X1: true,
  cutJFullUnlock: true,
} as const;

export const CUT_J_J_AMD_3_OWNER_APPROVED = true as const;

export const CUT_J_J_AMD_3_STATUS = "OWNER_APPROVED_IMPLEMENTED" as const;

/**
 * J-AMD-3 — Delivery workspace tree (direct children of `delivery`, in order).
 * Section nodes are header-only (no path). Leaf keys / paths / status unchanged
 * except the added `store-inquiries-admin` leaf. Workspace order unchanged.
 */
export const CUT_J_J_AMD_3_DELIVERY_TREE = [
  { key: "delivery-dashboard", children: [] },
  {
    key: "delivery-section-stores",
    children: [
      "stores-commerce",
      // 매장 입점 계약 목록 (설계 v2 §4-5, 2026-11-10)
      "store-partner-agreements",
      // 매장 공지 — 사장님 전용 운영 공지 (설계 v3.2 §3-4, 2026-11-10)
      "store-owner-notices",
      "business-shops",
      "store-products-admin",
    ],
  },
  {
    key: "delivery-orders",
    children: [
      "delivery-orders-list",
      "delivery-orders-action-queue",
      "delivery-orders-cancel",
      "delivery-orders-refund",
      "delivery-orders-logs",
      "delivery-order-buyers",
      "delivery-order-chats",
    ],
  },
  {
    key: "delivery-section-field",
    children: [
      "delivery-ops-console",
      "delivery-operations-stats",
      "delivery-riders-ops",
      "delivery-operation-alerts",
      "delivery-auto-actions",
      // 어드민 감사 4단계 (§1-3): 배달 출시 점검 → 시스템 › 출시 점검 (12-01 결정을 4단계 설계가 대체)
    ],
  },
  // 재감사 v2 §7 D17 (2026-12-04): 매장 신뢰 — 신고 · 후기 · 문의 (매장 묶음에서 분리)
  { key: "delivery-section-store-trust", children: ["store-reports-admin", "store-reviews-admin", "store-inquiries-admin"] },
  // 어드민 감사 4단계 (§1-3): 광고·홍보 — 쿠폰 · 상품권 · 매장 노출 (← 프로모션)
  {
    key: "delivery-section-ad-promo",
    // 어드민 감사 6단계 (§1-3 · §5-6): 배달 광고 범위판(공통 광고 부품 + lockedDomain="delivery")을 맨 앞에
    children: [
      "delivery-ads-ledger",
      "delivery-ads-approvals",
      "delivery-ads-placements",
      "delivery-ads-products",
      "delivery-ads-new",
      "store-coupon-control-center",
      "gift-certificates",
      "store-promo-control",
    ],
  },
  {
    key: "delivery-section-fees",
    // DIPICK 어드민 감사 v2 §9 (Owner 「구현 승인」 2026-12-02): 수수료 무료·감면 단독 메뉴
    children: ["store-fee-policies-admin", "store-fee-reliefs-admin", "store-settlements-admin"],
  },
  // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 「혜택·프로모션」 묶음 삭제 — 이벤트·광고 별칭(원래 메뉴 = 플랫폼 운영 › 이벤트 · 광고·배너 › 전체 광고)만 있었음
  {
    key: "delivery-section-home-layout",
    children: [
      "delivery-screens",
      /** (2026-10-30 Owner 승인 v6) — 고객 메뉴 「메뉴 관리」 단독 화면 */
      "delivery-menus",
      "stores-home-shelves",
      "stores-industries-management",
      "stores-browse-policy",
      // 마무리 R1 (2026-12-04 Owner 「별칭 0 · 중복 메뉴 삭제」): 배달 「하단 메뉴」(사이드바 숨김) 삭제 — 옛 화면은 9단계에서 지워
      // 주소가 시스템 › 하단 탭(`/admin/menus/main-bottom-nav`)으로 넘어가 같은 화면이 됐다. 원래 메뉴 한 곳(시스템)만 남김.
    ],
  },
  {
    key: "delivery-section-records",
    children: ["store-payment-events-admin"],
  },
  {
    key: "delivery-section-settings",
    children: [
      "delivery-distance",
      "delivery-ride-time",
      "store-settings-alerts",
      "commerce-settings-admin",
    ],
  },
] as const;

/** J-AMD-3 — added primary leaf (route existed; previously hidden from nav). */
export const CUT_J_J_AMD_3_ADDED_LEAF = {
  key: "store-inquiries-admin",
  path: "/admin/store-inquiries",
  workspace: "delivery",
  parent: "delivery-section-stores",
} as const;

/** J-AMD-3 — leaves moved out of delivery (same keys / paths). */
export const CUT_J_J_AMD_3_MOVED_OUT_OF_DELIVERY = [
  {
    key: "runtime-health",
    path: "/admin/runtime-health",
    workspace: "system",
    // J-AMD-5: `system-manage` dissolved — now a flat system leaf (master-only).
    parent: "system",
  },
  // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 「전체 처리 대기함」(/admin/order-notifications)은
  // 시스템 › 전체 처리 대기함 한 곳으로 합침 (CUT_J_SYSTEM_PLATFORM_V2 참고).
  // 어드민 감사 4단계 (§1-3 · 2026-12-03): 배달 출시 점검 → 시스템 › 출시 점검 (최고관리자 전용 그대로)
  {
    key: "delivery-release-gate",
    path: "/admin/delivery-release-gate",
    workspace: "system",
    parent: "system",
  },
] as const;

/** J-AMD-3 — old delivery section nodes removed once empty (i18n keys kept). */
export const CUT_J_J_AMD_3_REMOVED_SECTIONS = [
  "delivery-section-operations",
  "delivery-section-management",
  "delivery-section-policies",
  "delivery-section-platform",
  // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」)
  "delivery-section-promotions",
] as const;

export const CUT_J_J_AMD_4_OWNER_APPROVED = true as const;

export const CUT_J_J_AMD_4_STATUS = "OWNER_APPROVED_IMPLEMENTED" as const;

/**
 * J-AMD-4 — Chat workspace tree (direct children of `messenger`, in order).
 * Doc: `docs/admin/dibay-admin-chat-audit-design.md` §2 (O-C12).
 * Section nodes are header-only. Keys unchanged; 「거래」「배달 주문」 are type filters of
 * 전체채팅 (`/admin/chats?type=…`) — the old `?from=messenger` URLs stay as matchPaths only.
 */
/**
 * 채팅 Admin 설계 v2 §1-3 (Owner 승인 A-10) → telRING SSOT 개정 (Owner 2026-12-02 「설계안과 시안대로 구현」,
 * `docs/audit/telring-admin-audit-2026-12-02.md` §6-1): 대시보드 · 신고·제재(+채팅 이용 제한) · 채팅방(전체·일반 1:1·그룹·배달 주문)
 * · 통화 · 설정·점검(+연락처 동기화 설정). 거래 채팅방·거래 채팅 신고는 마켓 v2 M-1 대로 마켓 한 곳 (Owner 「권장안으로 진행」 2026-12-02).
 */
export const CUT_J_J_AMD_4_MESSENGER_TREE = [
  { key: "messenger-hub", children: [] },
  { key: "messenger-section-reports", children: ["chat-reported", "chat-restrictions"] },
  {
    key: "messenger-section-rooms",
    children: [
      "chat-all",
      "chat-general",
      "chat-group",
      // 마켓 재감사 v2 M-1 (2026-12-02): 「마켓」 유형 메뉴 삭제 → 마켓 › 거래 채팅방 (CUT_J_J_AMD_5_REMOVED_LEAVES)
      // 어드민 감사 4단계 G9 (2026-12-03): 「배달 주문」 유형 메뉴 삭제 → 배달·매장 › 주문 › 주문 채팅 한 곳 (CUT_J_J_AMD_5_REMOVED_LEAVES)
    ],
  },
  { key: "messenger-section-calls", children: ["chat-messenger"] },
  { key: "messenger-section-system", children: ["messenger-contacts", "chat-messenger-perf", "ops-docs-chat"] },
] as const;

/**
 * J-AMD-4 — reference leaves re-pointed from `?from=messenger` duplicates to 전체채팅 type filters.
 * 어드민 감사 4단계 G9 (2026-12-03): 배달 주문 채팅방은 배달·매장 › 주문 › 주문 채팅(`delivery-order-chats`) 한 곳 —
 * 같은 주소(채팅방 목록 배달 주문 거름)를 맡고, 옛 telRING 주소(`?from=messenger`)도 강조한다.
 */
export const CUT_J_J_AMD_4_REPOINTED_LEAVES = [
  {
    key: "delivery-order-chats",
    path: "/admin/chats?type=store_order",
    legacyMatchPath: "/admin/order-chats?from=messenger",
    workspace: "delivery",
  },
] as const;

/** J-AMD-4 — leaves moved into the chat workspace (same keys / paths). */
export const CUT_J_J_AMD_4_MOVED_INTO_MESSENGER = [
  {
    key: "ops-docs-chat",
    path: "/admin/docs/chat",
    workspace: "messenger",
    parent: "messenger-section-system",
  },
] as const;

/** J-AMD-4 — old chat section node removed once empty (i18n key kept). */
export const CUT_J_J_AMD_4_REMOVED_SECTIONS = ["messenger-advanced"] as const;

/** J-AMD-4 — redirect-only routes (never menu leaves). */
export const CUT_J_J_AMD_4_REDIRECTS = [
  { from: "/admin/chats/trade-complete", to: "/admin/trade-flow?panel=complete" },
] as const;

/** telRING SSOT (Owner 2026-12-02): 유형별 옛 목록 주소 → 채팅방 목록 한 주소 (딥링크 파라미터 유지 — `chatRoomTypeListHref`). */
export const CUT_J_TELRING_ROOM_TYPE_REDIRECTS = [
  { from: "/admin/chats/general", type: "general_direct" },
  { from: "/admin/chats/group", type: "group" },
] as const;

export const CUT_J_J_AMD_5_OWNER_APPROVED = true as const;

export const CUT_J_J_AMD_5_STATUS = "OWNER_APPROVED_IMPLEMENTED" as const;

/** J-AMD-5 source: Owner-approved 2026-10-20 design v4 (O-1 · O-2 · O-3), §1 + appendix (195 rows). */
export const CUT_J_J_AMD_5_SOURCE = "docs/admin/dibay-admin-unified-operations-design-v4.html" as const;

/**
 * J-AMD-5 (O-1) — workspace order unchanged; display labels change via i18n VALUES only
 * (workspace keys and i18n keys unchanged).
 */
export const CUT_J_J_AMD_5_WORKSPACE_LABELS = [
  { key: "dashboard", titleKey: "admin_menu_home", ko: "운영 홈" },
  { key: "members", titleKey: "admin_menu_members", ko: "회원·권한" },
  { key: "delivery", titleKey: "admin_menu_delivery", ko: B.DIPICK },
  { key: "finance", titleKey: "admin_menu_finance", ko: "결제·정산" },
  // 어드민 감사 4단계 (§1-2): 이벤트·앱 진입이 들어와 「광고·이벤트」 · 「플랫폼 운영」(promotion) 탭 삭제
  { key: "ads", titleKey: "admin_menu_ads", ko: "광고·이벤트" },
] as const;

/**
 * J-AMD-5 — members leaves (in order, design v4: 4 → 7). Two existing sub-screens exposed +
 * 「관리자 계정·권한」 `/admin/staff` (F3 new screen, master-only — APIs require super_admin).
 */
export const CUT_J_J_AMD_5_MEMBERS_LEAVES = [
  { key: "users", path: "/admin/users" },
  { key: "users-phone-verification", path: "/admin/users/phone-verification" },
  { key: "users-deletion-requests", path: "/admin/users/deletion-requests" },
  // 감사 v3 결정 3 (Owner 2026-12-02): CREW REP 정책 안내 — 시스템 › 설정관리 탭에서 회원·권한으로
  { key: "users-crew-rep-policy", path: "/admin/users/crew-rep-policy" },
  // Admin IA R1 (2026-10-30 Owner 권장안 승인 J-6): 메뉴 밖이던 회원 혜택 노출
  { key: "member-benefits", path: "/admin/member-benefits" },
  { key: "global-reports", path: "/admin/reports" },
  { key: "reports-logs", path: "/admin/reports/log" },
  { key: "audit-logs", path: "/admin/audit-logs" },
  { key: "admin-staff", path: "/admin/staff" },
] as const;

/**
 * Admin IA R1 (2026-10-30 Owner 권장안 승인) — members 를 3개 섹션으로 묶는다. leaf key·경로는 위 목록 그대로 (순서 동일).
 */
export const CUT_J_IA_R1_MEMBERS_TREE = [
  {
    key: "members-section-accounts",
    children: ["users", "users-phone-verification", "users-deletion-requests", "users-crew-rep-policy", "member-benefits"],
  },
  // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 리뷰·후기 별칭 2개 삭제 — 원래 메뉴(배달 › 매장 리뷰 · 거래 › 거래 후기) 한 곳
  {
    key: "members-section-moderation",
    children: ["global-reports", "reports-logs"],
  },
  { key: "members-section-admins", children: ["audit-logs", "admin-staff"] },
] as const;

/** J-AMD-5 (F3) — new members leaf: new route, super_admin only (menu `roles: ["master"]`). */
export const CUT_J_J_AMD_5_ADDED_STAFF_LEAF = {
  key: "admin-staff",
  path: "/admin/staff",
  workspace: "members",
  roles: ["master"],
  titleKey: "admin_menu_admin_staff",
} as const;

/**
 * 어드민 감사 4단계 (§1-3 · 2026-12-03) — 옛 「플랫폼 운영」(promotion) 탭의 메뉴가 간 곳 (키·주소·권한 불변).
 * J-AMD-5 (O-2) 의 promotion 트리를 대체한다.
 */
export const CUT_J_STAGE4_ADS_SECTIONS = [
  // 이벤트 (← 프로모션 › 프로모션)
  { key: "ads-section-events", children: ["promotion-events", "promotion-owner-requests"] },
  // 앱 진입 (← 프로모션 › 앱 진입) — 한눈에 보기 · OS 시작 화면
  { key: "ads-section-startup", children: ["ads-entry-overview", "ads-startup-os"] },
] as const;

/** 어드민 감사 4단계 — 옮긴 leaf → 새 탭·묶음 (키·주소 불변) */
export const CUT_J_STAGE4_MOVED_LEAVES = [
  { key: "promotion-events", workspace: "ads", parent: "ads-section-events" },
  { key: "promotion-owner-requests", workspace: "ads", parent: "ads-section-events" },
  { key: "ads-entry-overview", workspace: "ads", parent: "ads-section-startup" },
  { key: "ads-startup-os", workspace: "ads", parent: "ads-section-startup" },
  { key: "menu-main-bottom-nav", workspace: "system", parent: "system-section-app-settings" },
  { key: "menu-home-layout", workspace: "system", parent: "system-section-app-settings" },
  { key: "cp-notice", workspace: "system", parent: "cp-content" },
  { key: "cp-legal", workspace: "system", parent: "cp-content" },
  { key: "cp-business", workspace: "system", parent: "cp-content" },
  { key: "store-coupon-control-center", workspace: "delivery", parent: "delivery-section-ad-promo" },
  { key: "gift-certificates", workspace: "delivery", parent: "delivery-section-ad-promo" },
  { key: "store-promo-control", workspace: "delivery", parent: "delivery-section-ad-promo" },
  { key: "admin-inbox", workspace: "notifications", parent: "notifications" },
  { key: "delivery-release-gate", workspace: "system", parent: "system" },
] as const;

/** 어드민 감사 4단계 G9 — 메뉴에서 빠졌지만 같은 주소를 이제 다른 원래 메뉴가 맡는 옛 leaf */
export const CUT_J_STAGE4_ABSORBED_LEAVES = [
  { oldKey: "delivery-order-chats-messenger", newKey: "delivery-order-chats", path: "/admin/chats?type=store_order" },
] as const;

/** 어드민 감사 4단계 — 메뉴에서 빠지고 주소는 이동 규칙으로 넘기는 화면 (`lib/admin/admin-menu-legacy-redirects.ts`) */
export const CUT_J_STAGE4_REDIRECTED_PATHS = [
  "/admin/platform-promotion",
  "/admin/order-chats",
  "/admin/chats/business",
  "/admin/support?view=store_inquiries",
  "/admin/users/ops-history",
] as const;

/**
 * 감사 v3 (Owner 2026-12-02 「권장안대로 진행」 · docs/audit/admin-platform-system-audit-v3-2026-12-02.md 7절) —
 * 숨겨 두었던 시스템 화면을 코드까지 삭제(화면·컴포넌트·lib·API). 옛 주소는 404 (저장된 알림 링크 0건 · Owner 수용).
 * DB 표·admin_settings 키는 남긴다 (DROP 은 별도 승인).
 */
export const CUT_J_SYSTEM_V3_DELETED_ROUTES = [
  // 내부 도구 24 (옛 「platform-system」 묶음)
  "/admin/ops-board",
  "/admin/ops-docs",
  "/admin/ops-runbooks",
  "/admin/ops-knowledge",
  "/admin/ops-knowledge-graph",
  "/admin/ops-learning",
  "/admin/ops-maturity",
  "/admin/ops-benchmarks",
  "/admin/qa-board",
  "/admin/ops-routines",
  "/admin/product-backlog",
  "/admin/dev-sprints",
  "/admin/release-notes",
  "/admin/release-archive",
  "/admin/production-migration",
  "/admin/backup",
  "/admin/dr",
  "/admin/automation",
  "/admin/launch-readiness",
  "/admin/launch-week",
  "/admin/security",
  "/admin/performance",
  "/admin/usage",
  "/admin/memo",
  // 옛 시스템 상태 · 긴급 조치 · 운영 가이드 · 국가·언어
  "/admin/system",
  "/admin/feed-emergency",
  "/admin/docs/board",
  "/admin/app/countries",
  "/admin/app/languages",
  // 2026-11-11 삭제된 수동 Promote 화면 — 강조 메뉴(옛 시스템 상태)가 없어져 404 목록으로
  "/admin/system/deploy",
] as const;

/**
 * 시스템 묶음 (감사 v3 2026-12-02 → 어드민 감사 4단계 §1-3 2026-12-03): 처리 대기 현황 · 운영 상태 →
 * 앱 설정(일반 · 로그인 · 앱 버전 · 하단 탭 · 홈 구성) → 앱 콘텐츠(공지 · 약관 · 사업자 정보) →
 * 자료(최고관리자: 보관 기록 · 데이터 초기화) → 출시 점검(최고관리자).
 */
export const CUT_J_J_AMD_5_SYSTEM_TREE = [
  { key: "cp-dashboard", children: [] },
  { key: "runtime-health", children: [] },
  {
    key: "system-section-app-settings",
    children: ["settings-general", "settings-auth", "app-meta", "menu-main-bottom-nav", "menu-home-layout"],
  },
  { key: "cp-content", children: ["cp-notice", "cp-legal", "cp-business"] },
  { key: "system-section-data", children: ["system-data-archive", "system-data-retention", "system-prelaunch-reset"] },
  { key: "delivery-release-gate", children: [] },
] as const;

/** J-AMD-5 — system leaves that keep their previous master-only visibility. */
export const CUT_J_J_AMD_5_MASTER_ONLY_SYSTEM_LEAVES = [
  "runtime-health",
  // 어드민 감사 4단계: 시스템 › 출시 점검 (최고관리자 전용 그대로)
  "delivery-release-gate",
  "system-prelaunch-reset",
  // 어드민 감사 4단계: 시스템 › 자료 › 보관 기록 (← 재무 「보관 기록」 탭 · API = requireSuperAdmin)
  "system-data-archive",
  // 어드민 감사 8단계 R1: 시스템 › 자료 › 보관 기간 (API = requireSuperAdmin)
  "system-data-retention",
] as const;

/** J-AMD-5 (O-8) — hidden via `sidebarPublic: false` (code / URL / key kept). */
export const CUT_J_J_AMD_5_HIDDEN_LEAVES = [
  // 감사 v3 (2026-12-02): 국가·언어·옛 시스템 상태·긴급 조치·운영 가이드는 숨김이 아니라 코드 삭제 (CUT_J_SYSTEM_V3_DELETED_ROUTES) · FAQ 는 플랫폼 감사 v3 에서 삭제
] as const;

/**
 * 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」) — 감사 문서 `docs/audit/admin-system-hub-audit-2026-12-01.md`.
 * 불필요 묶음(통째 숨김): 내부 도구 24(운영 DB 저장 0건·코드 예시 데이터). 추천 6 은 플랫폼 감사 v3 §7 (2026-12-02) 에서 코드 삭제.
 * 각 화면 주소는 page.tsx redirect — 대상은 아래 `redirectTo`.
 */
export const CUT_J_SYSTEM_PLATFORM_V2 = {
  // 감사 v3 (2026-12-02): 내부 도구 묶음(platform-system)·옛 시스템 상태·긴급 조치·운영 가이드는 코드 삭제 (CUT_J_SYSTEM_V3_DELETED_ROUTES) · 추천(growth-rec)은 플랫폼 감사 v3 에서 삭제
  hiddenSections: [],
  redirectedLeaves: [],
  /** 별칭(entryAlias) 진입점 0개 — 같은 화면은 원래 메뉴 한 곳에만 */
  entryAliasCount: 0,
  /** 「전체 처리 대기함」 한 곳 = cp-dashboard (`/admin/customer-platform`, 종 목적지) */
  pendingWorkLeaf: { key: "cp-dashboard", path: "/admin/customer-platform", absorbs: "/admin/order-notifications" },
} as const;

/**
 * 플랫폼 감사 v3 §7 (Owner 「권장안대로 진행」 2026-12-02 · `docs/audit/admin-platform-system-audit-v3-2026-12-02.md`) —
 * 메뉴·화면·API 코드를 삭제한 leaf (DB 표는 남김). 옛 주소는 404 (저장 링크 0건 확인 · Owner 수용).
 */
export const CUT_J_PLATFORM_V3_DELETED_LEAVES = [
  { key: "my-sections", path: "/admin/my/sections" },
  { key: "my-services", path: "/admin/my/services" },
  { key: "manage-ab", path: "/admin/recommendation-experiments" },
  { key: "rec-analytics", path: "/admin/recommendation-analytics" },
  { key: "rec-monitoring", path: "/admin/recommendation-monitoring" },
  { key: "rec-deployments", path: "/admin/recommendation-deployments" },
  { key: "rec-automation", path: "/admin/recommendation-automation" },
  { key: "manage-reports", path: "/admin/recommendation-reports" },
  { key: "cp-faq", path: "/admin/customer-platform/faq" },
  // 홈 v2·유튜브 뉴스 설계 §3-8 (Owner 「크롤링 자체를 삭제」 2026-12-05) — 기사 가져오기 화면·API·예약 작업 코드 삭제(DB 표는 남김)
  { key: "community-external-import", path: "/admin/community/external-import" },
] as const;

/** 2026-10-30 Owner — 앱 버전·업데이트 설정(`app-meta`)은 O-8 숨김에서 해제해 시스템 사이드바에 노출. */
export const CUT_J_J_AMD_5_UNHIDDEN_LEAVES = [{ key: "app-meta", path: "/admin/app/meta" }] as const;

/**
 * J-AMD-5 (O-2) — duplicate leaves removed from the menu. URLs keep working and stay
 * highlightable through `coveredBy` (its path prefix or matchPaths).
 */
export const CUT_J_J_AMD_5_REMOVED_LEAVES = [
  {
    key: "cp-action-queue",
    path: "/admin/customer-platform#action-queue",
    coveredBy: "cp-dashboard",
    via: "path-prefix",
  },
  {
    key: "app-categories",
    path: "/admin/categories",
    coveredBy: "menu-trade",
    via: "matchPaths",
  },
  {
    key: "promotion-notifications",
    path: "/admin/platform-promotion/notifications",
    coveredBy: "cp-notification-engine",
    via: "matchPaths",
  },
  // 수동 Promote 화면(/admin/system/deploy, 2026-11-11 삭제)은 강조하던 옛 시스템 상태(/admin/system)가 감사 v3 에서 삭제되어
  // 이 표에서 빠지고 CUT_J_SYSTEM_V3_DELETED_ROUTES(404) 로 옮겼다.
  // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 같은 화면 아래쪽(#monitoring) 메뉴 — 모니터링 칸도 삭제
  {
    key: "cp-monitoring",
    path: "/admin/customer-platform#monitoring",
    coveredBy: "cp-dashboard",
    via: "path-prefix",
  },
  // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 고객지원 「전체 처리 대기함」 = 시스템 › 전체 처리 대기함과 같은 카드 화면 → 한 곳
  {
    key: "delivery-order-notifications",
    path: "/admin/order-notifications",
    coveredBy: "cp-dashboard",
    via: "matchPaths",
  },
  // 마켓 재감사 v2 §5 (Owner 「구현 승인」 2026-12-02): 마켓 「채팅 신고」 → 거래 신고 「거래 채팅」 탭 ·
  // 메신저 「채팅방 › 마켓」 중복 → 마켓 「거래 채팅방」 한 곳 (M-1)
  {
    key: "trade-chat-reports",
    path: "/admin/chats/reported?domain=trade",
    coveredBy: "reports-posts",
    via: "matchPaths",
  },
  {
    key: "chat-trade-messenger",
    path: "/admin/chats?type=trade",
    coveredBy: "chat-trade",
    via: "matchPaths",
  },
  // 어드민 감사 4단계 G9 (2026-12-03): 메신저 「배달 주문」 유형 메뉴(`delivery-order-chats-messenger`)는 같은 주소를
  // 배달·매장 › 주문 › 주문 채팅(`delivery-order-chats`)이 원래 메뉴로 맡아 이 표가 아니라 CUT_J_J_AMD_4_REPOINTED_LEAVES 에 있다.
] as const;

/**
 * 앱 진입 어드민 v3 §A (Owner 2026-11-17 「v3대로 진행」) — 광고·배너 › 앱 진입(`ads-section-startup`) 한 묶음.
 * 옛 leaf key 는 메뉴에서 없어지고, 같은 URL 은 새 key 가 맡는다(옛 주소는 그대로 열림 · startup-config 는 이동).
 */
export const CUT_J_APP_ENTRY_V3_SECTION = {
  key: "ads-section-startup",
  // 광고 어드민 통합 (2026-12-01): 묶음은 플랫폼 운영으로 · 인트로(광고 종류)는 광고·배너 › 전체 광고 편집 화면 · 팝업 목록은 전체 광고로 넘김
  // 어드민 감사 4단계 (2026-12-03): 플랫폼 운영 탭 삭제 → 광고·이벤트 › 앱 진입
  children: ["ads-entry-overview", "ads-startup-os"],
  workspace: "ads",
} as const;

export const CUT_J_APP_ENTRY_V3_MOVED_LEAVES = [
  { oldKey: "settings-os-start", newKey: "ads-startup-os", path: "/admin/platform-promotion/os-start" },
  { oldKey: "settings-intro", newKey: "ads-console-all", path: "/admin/platform-promotion/intro" },
  // OS 시작 화면과 한 화면 — 옛 주소는 page.tsx 서버 이동(redirect) · 메뉴 강조는 matchPaths
  { oldKey: "settings-startup-config", newKey: "ads-startup-os", path: "/admin/settings/startup-config" },
] as const;

/** J-AMD-5 — old section nodes removed once empty (i18n keys kept). */
export const CUT_J_J_AMD_5_REMOVED_SECTIONS = [
  "customer-platform",
  "app-config",
  "platform-ops",
  "manage",
  "manage-knowledge",
  "manage-eval",
  "system-release",
  "system-manage",
] as const;

export const CUT_J_NAV_SSOT = {
  menuTreeAuthority: "components/admin/admin-menu.ts",
  workspaceRoutingAuthority: "lib/admin/admin-workspace-routing.ts",
  shellAuthority: ["AdminPlatformShell", "AdminWorkspaceNav", "AdminWorkspaceSidebar"] as const,
  dissolvedWorkspaces: ["common", "growth"] as const,
  duplicatePrimaryLeafForbidden: true,
  newShellRoutesForbidden: [
    "/admin/ads-v2",
    "/admin/growth-v2",
    "/admin/finance-v2",
    "/admin/support-v2",
    "/admin/control-plane-v2",
  ] as const,
} as const;

/** Config stays domain-owned; ads ops is common UX entry. */
export const CUT_J_CONFIG_VS_OPERATION = {
  homeConfigRoute: "/admin/stores-home-shelves",
  homeConfigWorkspace: "delivery",
  categoryConfigRoute: "/admin/stores-category-policy",
  categoryConfigWorkspace: "delivery",
  // 광고 어드민 통합 (2026-12-01): 배달 광고 운영 = 전체 광고(DIPICK) · 위치 지도 = 자리·순서
  deliveryAdsOpsRoute: "/admin/advertising/ads",
  deliveryAdsOpsWorkspace: "ads",
  placementMapRoute: "/admin/delivery-ads/inventory",
  placementMapWorkspace: "ads",
  placementMapIsConfigWriter: false,
} as const;

export const CUT_J_LEGACY_PRIMARY_FORBIDDEN = {
  platformInquiriesPrimary: "/admin/platform-inquiries",
  ast002StorePointChargesMenuKey: "store-point-charges-admin",
  growthWorkspaceKey: "growth",
  commonWorkspaceKey: "common",
} as const;

/** CUT I Production P0 carry — do not delete or re-claim as PASS in CUT J. */
export const CUT_I_CARRY_INTO_J = {
  financeF1F3F4F7: "NOT_PROVEN",
  coinSaleRecognition: "NOT_PROVEN",
  adsApplyActiveApp: "NOT_PROVEN",
  pauseResumeEnd: "NOT_PROVEN",
  popupRuntime: "NOT_PROVEN",
  actionCenterProductionUi: "PARTIAL",
  placementActiveEligibility: "PARTIAL",
  creativeLiveParity: "PARTIAL",
  tabletRealDevice: "NOT_PROVEN",
  resetStorage: "NOT_IMPLEMENTED",
  resetAuth: "NOT_IMPLEMENTED",
  resetOverall: "PARTIAL",
} as const;

export function assertAdminRealOperationCutJIaSeparationHardLock(): boolean {
  const order = [...CUT_J_WORKSPACE_ORDER];
  const jAmd1Ok =
    order[0] === "dashboard" &&
    order[1] === "members" &&
    CUT_J_J_AMD_1_OWNER_APPROVED === true &&
    CUT_J_J_AMD_1_REJECTED.fullWorkspaceReorder_J_AMD_2 === true &&
    CUT_J_J_AMD_1_REJECTED.adsPromotionSingleParent_B_X1 === true &&
    CUT_J_J_AMD_1_REJECTED.cutJFullUnlock === true &&
    CUT_J_J_AMD_1_MEMBERS_LEAVES.length === 4;

  const jAmd3Ok =
    CUT_J_J_AMD_3_OWNER_APPROVED === true &&
    CUT_J_J_AMD_3_DELIVERY_TREE[0].key === "delivery-dashboard" &&
    // 5-G 「기록」 그룹 추가 (2026-10-29) = 9 · 감사 v2 (2026-12-01) 혜택·프로모션 별칭 묶음 삭제 = 8 · 4단계 광고·홍보 = 9
    // · 재감사 v2 §7 D17 (2026-12-04) 매장 신뢰 묶음 = 10
    CUT_J_J_AMD_3_DELIVERY_TREE.length === 10 &&
    // 4단계: + 배달 출시 점검 → 시스템
    CUT_J_J_AMD_3_MOVED_OUT_OF_DELIVERY.length === 2;

  const jAmd4Ok =
    CUT_J_J_AMD_4_OWNER_APPROVED === true &&
    CUT_J_J_AMD_4_MESSENGER_TREE[0].key === "messenger-hub" &&
    CUT_J_J_AMD_4_MESSENGER_TREE.length === 5 &&
    CUT_J_J_AMD_4_REPOINTED_LEAVES.every((l) => !l.path.includes("from=messenger"));

  const jAmd5Ok =
    CUT_J_J_AMD_5_OWNER_APPROVED === true &&
    // 감사 v3 (2026-12-02): 내부 도구 24 + 옛 시스템 화면 5 = 코드 삭제 29 (+ 2026-11-11 삭제 수동 Promote 1 = 30) · 시스템 묶음 6
    CUT_J_SYSTEM_V3_DELETED_ROUTES.length === 30 &&
    // 4단계: 처리 대기 · 운영 상태 · 앱 설정 · 앱 콘텐츠 · 자료 · 출시 점검
    CUT_J_J_AMD_5_SYSTEM_TREE.length === 6 &&
    // Admin IA R1 (2026-10-30 Owner 권장안 승인): + 회원 혜택 = 8 · 감사 v3 결정 3: + CREW REP 정책 = 9, 관리자 계정은 마지막 유지
    CUT_J_J_AMD_5_MEMBERS_LEAVES.length === 9 &&
    CUT_J_J_AMD_5_MEMBERS_LEAVES[8].path === CUT_J_J_AMD_5_ADDED_STAFF_LEAF.path &&
    CUT_J_IA_R1_MEMBERS_TREE.length === 3 &&
    CUT_J_J_AMD_5_REMOVED_LEAVES.length === 7 && // 감사 v2: + cp-monitoring · delivery-order-notifications · 감사 v3: − system-deploy(404 목록으로) · 마켓 v2: + 채팅 신고 · 메신저 마켓
    CUT_J_J_AMD_5_HIDDEN_LEAVES.length === 0 && // 감사 v3: 숨김 leaf 는 모두 코드 삭제 (시스템 5 · FAQ)
    CUT_J_SYSTEM_PLATFORM_V2.entryAliasCount === 0 &&
    CUT_J_J_AMD_5_UNHIDDEN_LEAVES.length === 1 &&
    // 어드민 감사 4단계: 「프로모션」 탭 없음 · 공통 7 → 서비스 4
    !(order as readonly string[]).includes("promotion") &&
    order.length === 11 &&
    CUT_J_STAGE4_WORKSPACE_GROUPS.common.length + CUT_J_STAGE4_WORKSPACE_GROUPS.service.length === 11;

  return (
    ADMIN_REAL_OPERATION_CUT_J_LOCKED === true &&
    CUT_J_NAV_SSOT.duplicatePrimaryLeafForbidden === true &&
    CUT_J_CONFIG_VS_OPERATION.placementMapIsConfigWriter === false &&
    CUT_J_CONFIG_VS_OPERATION.homeConfigWorkspace === "delivery" &&
    CUT_J_CONFIG_VS_OPERATION.deliveryAdsOpsWorkspace === "ads" &&
    CUT_I_CARRY_INTO_J.financeF1F3F4F7 === "NOT_PROVEN" &&
    CUT_I_CARRY_INTO_J.adsApplyActiveApp === "NOT_PROVEN" &&
    CUT_I_CARRY_INTO_J.resetStorage === "NOT_IMPLEMENTED" &&
    jAmd1Ok &&
    jAmd3Ok &&
    jAmd4Ok &&
    jAmd5Ok
  );
}

/**
 * 알림 감사 2026-12-02 1단계 (Owner 「1단계 진행」): 알림음 주소를 알림 아래로 옮김 — 옛 주소는 page.tsx redirect.
 * (옛 /admin/settings/notifications 는 시스템 「설정관리」 접두에 걸려 위쪽 메뉴가 시스템으로 바뀌던 결함 2-1)
 */
export const CUT_J_NOTIFICATIONS_S1_REDIRECTED_PATHS = ["/admin/settings/notifications"] as const;

/**
 * 광고 어드민 통합 (Owner 「권장안대로 승인」 2026-12-01 · 설계 docs/audit/ads-contract-redesign-2026-11-30/plan.html v3 §4) —
 * 메뉴에서 빠진 옛 광고 목록 leaf. 주소는 새 화면으로 넘긴다(`lib/admin/ads-console/legacy-redirects.ts` · 거름 쿼리 유지).
 */
export const CUT_J_ADS_CONSOLE_REDIRECTED_PATHS = [
  "/admin/advertising/boosts",
  "/admin/advertising/applications",
  "/admin/advertising/operations",
  "/admin/advertising/banners",
  "/admin/advertising/lounge-slots",
  "/admin/feed-ads",
  "/admin/feed-ad-products",
  "/admin/trade/promotions",
  "/admin/community/promotions",
  "/admin/platform-popup",
  "/admin/ptr-reveal-ads",
  "/admin/my/banners",
  "/admin/delivery-ads/manage",
  "/admin/ad-applications",
  "/admin/delivery-ads",
  // 이벤트 배너 독립 메뉴 삭제 (감사 보완 2026-12-01) — 옛 목록 → 전체 광고 · 이벤트 배너(상단)
  "/admin/platform-promotion/banners",
  // 광고 설계 v4 7-18 · 7-19 (Owner 「권장안대로 승인」 2026-12-01): 충전 승인 하나 · 같은 값을 두 곳에서 고치던 옛 화면
  "/admin/point-charges",
  // 마켓 충전 신청 = 마켓 › 포인트 범위판 (어드민 감사 6단계 G11 · 2026-12-03) — 넘김 없음 (`/admin/trade/point-charges` 는 메뉴 leaf)
  // 정보 공유 충전 신청 = 정보 공유 › 포인트 (공통) 범위판 (설계 v2 §5-2 · Owner 2026-12-02) — 넘김 없음
  "/admin/delivery-ads/cash-charges",
  "/admin/trade-ad-policies",
  "/admin/delivery-ads/commercial-settings",
  "/admin/delivery-ads/inventory",
  "/admin/platform-promotion/intro",
] as const;

/** 광고 어드민 통합 (2026-12-01) — 메뉴에서 빠졌지만 화면은 그대로인 옛 leaf → 이제 그 주소를 강조하는 광고·배너 메뉴 (matchPaths) */
export const CUT_J_ADS_CONSOLE_ABSORBED_LEAVES = [
  { oldKey: "trade-ad-policies", newKey: "ads-authority-products", path: "/admin/trade-ad-policies" },
  { oldKey: "ads-placement-map", newKey: "ads-authority-placements", path: "/admin/delivery-ads/inventory#placement-map" },
  { oldKey: "delivery-ads-commercial", newKey: "ads-authority-products", path: "/admin/delivery-ads/commercial-settings" },
  { oldKey: "ads-paid", newKey: "ads-console-all", path: "/admin/promoted-items" },
] as const;

/**
 * 정보 공유 단독 운영 설계 v2 §5-2 (Owner 2026-12-02 「계획안 시안대로」) — 메뉴에서 빠졌지만 화면은 그대로인 옛 leaf → 그 주소를 강조하는 정보 공유 메뉴 (matchPaths).
 * 공지·고정 = 게시글 안 탭.
 */
export const CUT_J_INFO_SHARE_ABSORBED_LEAVES = [
  { oldKey: "community-notices", newKey: "community-posts", path: "/admin/community/notices" },
] as const;
