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
 */

import { DIBAY_SERVICE_BRAND as B } from "@/lib/brand/dibay-service-brand";

export const ADMIN_REAL_OPERATION_CUT_J_LOCK_ID =
  "dibay-admin-real-operation-cut-j-ia-separation-hard-lock" as const;

export const ADMIN_REAL_OPERATION_CUT_J_LOCKED = true as const;

/**
 * Live-enforced top-level workspace order (must match `adminMenu` keys).
 * J-AMD-1: members after dashboard; all other relative order preserved.
 */
export const CUT_J_WORKSPACE_ORDER = [
  "dashboard",
  "members",
  "delivery",
  "trade",
  "community",
  "messenger",
  "finance",
  "ads",
  "promotion",
  "support",
  "notifications",
  "system",
] as const;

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
      "store-inquiries-admin",
      "store-reports-admin",
      "store-reviews-admin",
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
      // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 배달 출시 점검은 배달 전용 → 시스템에서 이동
      "delivery-release-gate",
    ],
  },
  {
    key: "delivery-section-fees",
    children: ["store-fee-policies-admin", "store-settlements-admin"],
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
      "delivery-bottom-nav",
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
  // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 배달 출시 점검은 다시 배달(현장 운영)로, 「전체 처리 대기함」(/admin/order-notifications)은
  // 시스템 › 전체 처리 대기함 한 곳으로 합침 (CUT_J_SYSTEM_PLATFORM_V2 참고).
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
/** 채팅 Admin 설계 v2 §1-3 (Owner 승인 A-10): 긴급도 순 — 대시보드 · 신고 · 통화 · 채팅방(활동량 순) · 시스템. */
export const CUT_J_J_AMD_4_MESSENGER_TREE = [
  { key: "messenger-hub", children: [] },
  { key: "messenger-section-reports", children: ["chat-reported"] },
  { key: "messenger-section-calls", children: ["chat-messenger"] },
  {
    key: "messenger-section-rooms",
    children: [
      "chat-all",
      "chat-trade-messenger",
      "delivery-order-chats-messenger",
      "chat-general",
      "chat-group",
    ],
  },
  { key: "messenger-section-system", children: ["chat-messenger-perf", "ops-docs-chat"] },
] as const;

/** J-AMD-4 — reference leaves re-pointed from `?from=messenger` duplicates to 전체채팅 type filters. */
export const CUT_J_J_AMD_4_REPOINTED_LEAVES = [
  {
    key: "chat-trade-messenger",
    path: "/admin/chats?type=trade",
    legacyMatchPath: "/admin/chats/trade?from=messenger",
  },
  {
    key: "delivery-order-chats-messenger",
    path: "/admin/chats?type=store_order",
    legacyMatchPath: "/admin/order-chats?from=messenger",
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
  { key: "ads", titleKey: "admin_menu_ads", ko: "광고·배너" },
  { key: "promotion", titleKey: "admin_menu_promotion", ko: "플랫폼 운영" },
] as const;

/**
 * J-AMD-5 — members leaves (in order, design v4: 4 → 7). Two existing sub-screens exposed +
 * 「관리자 계정·권한」 `/admin/staff` (F3 new screen, master-only — APIs require super_admin).
 */
export const CUT_J_J_AMD_5_MEMBERS_LEAVES = [
  { key: "users", path: "/admin/users" },
  { key: "users-phone-verification", path: "/admin/users/phone-verification" },
  { key: "users-deletion-requests", path: "/admin/users/deletion-requests" },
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
    children: ["users", "users-phone-verification", "users-deletion-requests", "member-benefits"],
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
 * J-AMD-5 (O-2) — promotion (「플랫폼 운영」) tree, direct children in order.
 * Section nodes are header-only; section keys reused (settings-startup = 앱 화면 구성,
 * cp-content = 공통 콘텐츠). Leaf keys / paths unchanged.
 */
export const CUT_J_J_AMD_5_PROMOTION_TREE = [
  { key: "promotion-home", children: [] },
  // Admin IA R1 (2026-10-30 Owner 권장안 승인): 캠페인성 leaf 5개를 「프로모션」 섹션으로 (key·경로 불변)
  {
    key: "promotion-section-campaigns",
    children: [
      "promotion-events",
      "promotion-owner-requests",
      // 광고 어드민 통합 (2026-12-01 · 설계 v3 §4): 광고 아닌 쿠폰 운영·상품권·기획 프로모션 → 플랫폼 운영 한 곳 (원래 메뉴 · DIPICK 중복 제거)
      "store-coupon-control-center",
      "gift-certificates",
      "store-promo-control",
      // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 「광고」 별칭 삭제 — 원래 메뉴 = 광고·배너 › 전체 광고
    ],
  },
  // 앱 진입 (한눈에 보기 · OS 시작 화면) — 광고 어드민 통합 (2026-12-01): OS 시작 화면은 광고가 아니라 플랫폼 운영
  { key: "ads-section-startup", children: ["ads-entry-overview", "ads-startup-os"] },
  {
    key: "settings-startup",
    children: [
      // 앱 진입 어드민 v3 §A (Owner 2026-11-17 「v3대로 진행」): OS 시작 화면·인트로·앱 첫 진입 화면 leaf →
      // 광고·배너 › 앱 진입 (CUT_J_APP_ENTRY_V3_MOVED_LEAVES)
      "menu-main-bottom-nav",
      // 앱 홈 「홈 구성」 (Owner 「구현 시작」 2026-11-09 · 홈 설계안 v11 §7)
      "menu-home-layout",
      // 내정보 배너(광고 종류)는 광고·배너 › 전체 광고 (2026-12-01)
      // 플랫폼 감사 v3 §7 (Owner 「권장안대로 진행」 2026-12-02): MY 섹션·MY 서비스(앱 반영 0곳) 코드 삭제
    ],
  },
  // 플랫폼 감사 v3 §7 (2026-12-02): 「추천」 묶음(growth-rec) 6개 화면 코드 삭제
  // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 「카테고리·분류」 별칭 3개 삭제 — 원래 메뉴(거래 · 커뮤니티 · 배달) 한 곳
  // 플랫폼 감사 v3 §7 (2026-12-02): FAQ(cp-faq) 메뉴 정의 삭제 — 계약 「FAQ ABSENT LOCK」
  { key: "cp-content", children: ["cp-notice", "cp-legal", "cp-business"] },
] as const;

/** J-AMD-5 (O-3) — master-only 「내부 도구」 section (reused key `platform-system`). */
export const CUT_J_J_AMD_5_INTERNAL_TOOLS_SECTION = {
  key: "platform-system",
  roles: ["master"],
} as const;

/** J-AMD-5 (O-3) — the 24 internal tools (in order). URLs / pages kept. */
export const CUT_J_J_AMD_5_INTERNAL_TOOLS = [
  { key: "manage-ops-board", path: "/admin/ops-board" },
  { key: "manage-docs", path: "/admin/ops-docs" },
  { key: "manage-runbooks", path: "/admin/ops-runbooks" },
  { key: "manage-kb", path: "/admin/ops-knowledge" },
  { key: "manage-kg", path: "/admin/ops-knowledge-graph" },
  { key: "manage-learning", path: "/admin/ops-learning" },
  { key: "manage-maturity", path: "/admin/ops-maturity" },
  { key: "manage-benchmarks", path: "/admin/ops-benchmarks" },
  { key: "system-qa", path: "/admin/qa-board" },
  { key: "system-longrun", path: "/admin/ops-routines" },
  { key: "system-backlog", path: "/admin/product-backlog" },
  { key: "system-sprint", path: "/admin/dev-sprints" },
  { key: "system-release-notes", path: "/admin/release-notes" },
  { key: "system-release-archive", path: "/admin/release-archive" },
  { key: "system-release-migration", path: "/admin/production-migration" },
  { key: "system-backup", path: "/admin/backup" },
  { key: "system-dr", path: "/admin/dr" },
  { key: "system-automation", path: "/admin/automation" },
  { key: "ops-launch-readiness", path: "/admin/launch-readiness" },
  { key: "ops-launch-week", path: "/admin/launch-week" },
  { key: "system-security", path: "/admin/security" },
  { key: "system-performance", path: "/admin/performance" },
  { key: "system-usage", path: "/admin/usage" },
  { key: "ops-memo", path: "/admin/memo" },
] as const;

/**
 * J-AMD-5 — system tree (direct children in order). Leaves that were master-only before
 * (inside `platform-system`) keep `roles: ["master"]` — no menu visibility change.
 * `ops-docs-board` (운영 가이드) is outside any role-restricted section (all admins).
 */
export const CUT_J_J_AMD_5_SYSTEM_TREE = [
  { key: "cp-dashboard", children: [] },
  { key: "system-status", children: [] },
  { key: "runtime-health", children: [] },
  { key: "settings-general", children: [] },
  { key: "settings-auth", children: [] },
  { key: "system-hotfix", children: [] },
  { key: "system-prelaunch-reset", children: [] },
  { key: "ops-docs-board", children: [] },
  { key: "app-countries", children: [] },
  { key: "app-languages", children: [] },
  { key: "app-meta", children: [] },
  {
    key: "platform-system",
    children: [
      "manage-ops-board",
      "manage-docs",
      "manage-runbooks",
      "manage-kb",
      "manage-kg",
      "manage-learning",
      "manage-maturity",
      "manage-benchmarks",
      "system-qa",
      "system-longrun",
      "system-backlog",
      "system-sprint",
      "system-release-notes",
      "system-release-archive",
      "system-release-migration",
      "system-backup",
      "system-dr",
      "system-automation",
      "ops-launch-readiness",
      "ops-launch-week",
      "system-security",
      "system-performance",
      "system-usage",
      "ops-memo",
    ],
  },
] as const;

/** J-AMD-5 — system leaves that keep their previous master-only visibility. */
export const CUT_J_J_AMD_5_MASTER_ONLY_SYSTEM_LEAVES = [
  "system-status",
  "runtime-health",
  // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 배달 › 현장 운영으로 옮겼지만 최고관리자 전용은 그대로
  "delivery-release-gate",
  "system-hotfix",
  "system-prelaunch-reset",
] as const;

/** J-AMD-5 (O-8) — hidden via `sidebarPublic: false` (code / URL / key kept). */
export const CUT_J_J_AMD_5_HIDDEN_LEAVES = [
  { key: "app-countries", path: "/admin/app/countries" },
  { key: "app-languages", path: "/admin/app/languages" },
  // 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 불필요(가짜·미연결·깨짐) — 메뉴 숨김 · 화면 주소는 redirect (코드 보존)
  { key: "system-status", path: "/admin/system" },
  { key: "system-hotfix", path: "/admin/feed-emergency" },
  { key: "ops-docs-board", path: "/admin/docs/board" },
] as const;

/**
 * 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」) — 감사 문서 `docs/audit/admin-system-hub-audit-2026-12-01.md`.
 * 불필요 묶음(통째 숨김): 내부 도구 24(운영 DB 저장 0건·코드 예시 데이터). 추천 6 은 플랫폼 감사 v3 §7 (2026-12-02) 에서 코드 삭제.
 * 각 화면 주소는 page.tsx redirect — 대상은 아래 `redirectTo`.
 */
export const CUT_J_SYSTEM_PLATFORM_V2 = {
  hiddenSections: [
    { key: "platform-system", redirectTo: "/admin/customer-platform" },
  ],
  redirectedLeaves: [
    { key: "system-status", path: "/admin/system", redirectTo: "/admin/runtime-health" },
    { key: "system-hotfix", path: "/admin/feed-emergency", redirectTo: "/admin/customer-platform" },
    { key: "ops-docs-board", path: "/admin/docs/board", redirectTo: "/admin/docs/chat" },
  ],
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
  // 수동 Promote 화면 삭제 (배포 구조 7단계, Owner 「7단계 진행」 2026-11-11) — 운영 반영은 dev→main PR 병합.
  {
    key: "system-deploy",
    path: "/admin/system/deploy",
    coveredBy: "system-status",
    via: "path-prefix",
  },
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
] as const;

/** J-AMD-5 — leaves moved from system into promotion (same keys / paths). */
export const CUT_J_J_AMD_5_MOVED_INTO_PROMOTION = [
  // settings-startup-config: 앱 진입 어드민 v3 (2026-11-17) 에서 OS 시작 화면과 한 화면 → CUT_J_APP_ENTRY_V3_MOVED_LEAVES
  "menu-main-bottom-nav",
  // 플랫폼 감사 v3 §7 (2026-12-02): MY 섹션·MY 서비스·추천 6·FAQ 삭제
  "cp-notice",
  "cp-legal",
  "cp-business",
] as const;

/**
 * 앱 진입 어드민 v3 §A (Owner 2026-11-17 「v3대로 진행」) — 광고·배너 › 앱 진입(`ads-section-startup`) 한 묶음.
 * 옛 leaf key 는 메뉴에서 없어지고, 같은 URL 은 새 key 가 맡는다(옛 주소는 그대로 열림 · startup-config 는 이동).
 */
export const CUT_J_APP_ENTRY_V3_SECTION = {
  key: "ads-section-startup",
  // 광고 어드민 통합 (2026-12-01): 묶음은 플랫폼 운영으로 · 인트로(광고 종류)는 광고·배너 › 전체 광고 편집 화면 · 팝업 목록은 전체 광고로 넘김
  children: ["ads-entry-overview", "ads-startup-os"],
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
    // 5-G 「기록」 그룹 추가 (2026-10-29) = 9 · 감사 v2 (2026-12-01) 혜택·프로모션 별칭 묶음 삭제 = 8
    CUT_J_J_AMD_3_DELIVERY_TREE.length === 8 &&
    CUT_J_J_AMD_3_MOVED_OUT_OF_DELIVERY.length === 1;

  const jAmd4Ok =
    CUT_J_J_AMD_4_OWNER_APPROVED === true &&
    CUT_J_J_AMD_4_MESSENGER_TREE[0].key === "messenger-hub" &&
    CUT_J_J_AMD_4_MESSENGER_TREE.length === 5 &&
    CUT_J_J_AMD_4_REPOINTED_LEAVES.every((l) => !l.path.includes("from=messenger"));

  const jAmd5Ok =
    CUT_J_J_AMD_5_OWNER_APPROVED === true &&
    CUT_J_J_AMD_5_INTERNAL_TOOLS.length === 24 &&
    // Admin IA R1 (2026-10-30 Owner 권장안 승인): + 회원 혜택 = 8, 관리자 계정은 마지막 유지
    CUT_J_J_AMD_5_MEMBERS_LEAVES.length === 8 &&
    CUT_J_J_AMD_5_MEMBERS_LEAVES[7].path === CUT_J_J_AMD_5_ADDED_STAFF_LEAF.path &&
    CUT_J_IA_R1_MEMBERS_TREE.length === 3 &&
    CUT_J_J_AMD_5_INTERNAL_TOOLS_SECTION.roles.length === 1 &&
    CUT_J_J_AMD_5_INTERNAL_TOOLS_SECTION.roles[0] === "master" &&
    CUT_J_J_AMD_5_REMOVED_LEAVES.length === 6 && // 감사 v2: + cp-monitoring · delivery-order-notifications
    CUT_J_J_AMD_5_HIDDEN_LEAVES.length === 5 && // app-meta 노출 (2026-10-30 Owner) · 감사 v2: + 시스템 상태·긴급 조치·운영 가이드 · 플랫폼 감사 v3: − FAQ
    CUT_J_SYSTEM_PLATFORM_V2.entryAliasCount === 0 &&
    CUT_J_J_AMD_5_UNHIDDEN_LEAVES.length === 1 &&
    CUT_J_J_AMD_5_PROMOTION_TREE[0].key === "promotion-home";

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
  "/admin/trade/point-charges",
  "/admin/community/point-charges",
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
