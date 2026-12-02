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
/** 정보 공유 범위 문의 목록 (단독 운영 1단계 · 2026-12-01) — 정보 공유 안에서 열리는 문의 화면 */
export const ARO_IA_001_COMMUNITY_SUPPORT_PATH = "/admin/community/support" as const;

/** Canonical writers — must remain unchanged by ARO-IA-001. */
export const ARO_IA_001_OWNERS = {
  promotion: "point_promotion_orders",
  pointPolicy: "board_point_policies",
  report: "community_reports",
} as const;

/** 정보 공유 단독 운영 설계 v2 §5-2 (Owner 「1단계 시작」 2026-12-01) — 10 묶음 순서. 옛 「콘텐츠 운영」 묶음은 콘텐츠·설정으로 나눔. */
export const ARO_IA_001_COMMUNITY_SECTION_KEYS = [
  "community-section-ops",
  "community-section-moderation",
  "community-section-content",
  "community-section-moim",
  "community-section-members",
  // 광고 (공통) — Owner 2026-12-02 「정보 공유에서도 관리」로 유지 (감사 v2 별칭 삭제의 예외)
  "community-section-promotion",
  "community-section-promo-point",
  "community-section-support",
  // 알림 (공통) 범위판 (설계 v2 §5-2)
  "community-section-notifications",
  "community-section-settings",
] as const;
