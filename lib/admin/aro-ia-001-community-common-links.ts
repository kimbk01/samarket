/**
 * ARO-IA-001 — Domain ↔ Common connection routes (Community starting evidence).
 * Navigation / labels only — no SSOT migration.
 */
export const ARO_IA_001_COMMUNITY_PROMOTIONS_PATH = "/admin/community/promotions" as const;
export const ARO_IA_001_COMMUNITY_POINT_POLICIES_PATH = "/admin/community/point-policies" as const;
export const ARO_IA_001_COMMUNITY_REPORTS_PATH = "/admin/community/reports" as const;

/** Common Ads Control Plane hub (not Community promotion writer). */
export const ARO_IA_001_ADS_HUB_PATH = "/admin/delivery-ads" as const;
/** Canonical Finance Point policy console. */
export const ARO_IA_001_FINANCE_POINT_POLICIES_PATH = "/admin/point-policies" as const;
/** Support Case inbox (≠ community_reports). */
export const ARO_IA_001_SUPPORT_PATH = "/admin/support" as const;

/** Canonical writers — must remain unchanged by ARO-IA-001. */
export const ARO_IA_001_OWNERS = {
  promotion: "point_promotion_orders",
  pointPolicy: "board_point_policies",
  report: "community_reports",
} as const;

/** 커뮤니티 Admin 설계 v2 §B-2 — 9 그룹 순서 (Owner 승인) + 「모임」 그룹(신규 모임 어드민 M5, 설계 moim §8 · 2026-11-12) = 10. */
export const ARO_IA_001_COMMUNITY_SECTION_KEYS = [
  "community-section-ops",
  "community-section-moderation",
  "community-section-content",
  "community-section-moim",
  "community-section-members",
  // 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 「프로모션」 묶음 삭제 — 이벤트·광고 별칭만 있었음 (원래 메뉴 = 플랫폼 운영 › 이벤트 · 광고·배너 › 전체 광고)
  "community-section-promo-point",
  "community-section-support",
  "community-section-content-ops",
  "community-section-settings",
] as const;
