/**
 * Platform Popup — shared types / constants.
 * Presentation LOCK reopened Owner 2026-09-20 (CUT 1) — see presentation-contract.ts.
 * Product/geometry docs remain historical evidence until CUT 1 lock rewrite.
 */

export const PLATFORM_POPUP_DEFAULT_TIMEZONE = "Asia/Manila" as const;

/** CARD creative default aspect (ARTWORK uses intrinsic). */
export const PLATFORM_POPUP_CREATIVE_ASPECT = { w: 36, h: 25 } as const;

export {
  PLATFORM_POPUP_PRESENTATION_TYPES,
  PLATFORM_POPUP_INTERRUPTIVE_PRESENTATIONS,
  PLATFORM_POPUP_CREATIVE_MODES,
  PLATFORM_POPUP_FREQUENCY_MODES,
  type PlatformPopupPresentationType,
  type PlatformPopupInterruptivePresentation,
  type PlatformPopupCreativeMode,
  type PlatformPopupFrequencyMode,
} from "@/lib/platform-popup/presentation-contract";

export const PLATFORM_POPUP_CAMPAIGN_STATUSES = [
  "draft",
  "pending_review",
  "approved",
  "scheduled",
  "active",
  "paused",
  "ended",
  "rejected",
] as const;
export type PlatformPopupCampaignStatus = (typeof PLATFORM_POPUP_CAMPAIGN_STATUSES)[number];

export const PLATFORM_POPUP_APPROVAL_STATUSES = [
  "not_submitted",
  "pending_review",
  "approved",
  "rejected",
] as const;
export type PlatformPopupApprovalStatus = (typeof PLATFORM_POPUP_APPROVAL_STATUSES)[number];

export const PLATFORM_POPUP_SUPPRESSION_MODES = [
  "CLOSE",
  "SESSION",
  "TODAY",
  "DURATION",
  "CAMPAIGN",
] as const;
export type PlatformPopupSuppressionMode = (typeof PLATFORM_POPUP_SUPPRESSION_MODES)[number];

export const PLATFORM_POPUP_CTA_TYPES = [
  "trade_listing",
  "community_post",
  "store",
  "internal_page",
  "external_url",
  "event_detail",
] as const;
export type PlatformPopupCtaType = (typeof PLATFORM_POPUP_CTA_TYPES)[number];

export const PLATFORM_POPUP_EVENT_TYPES = [
  "eligible",
  "impression",
  "click",
  "dismiss",
  "suppress",
  "landing_success",
  "landing_failure",
] as const;
export type PlatformPopupEventType = (typeof PLATFORM_POPUP_EVENT_TYPES)[number];

/** Canonical advertising surfaces (Admin/Owner DB SSOT + placement UI). */
export const PLATFORM_POPUP_TARGET_SURFACES = [
  "GLOBAL",
  /** 앱 홈 `/`·`/home` (Owner 「구현 시작」 2026-11-09) — DB 허용값 마이그레이션 20271109120100 */
  "HOME",
  "COMMUNITY",
  /** 모임 `/moim` — 정보 공유와 따로 고른다 (Owner 2026-12-01 · 마이그레이션 20271201200000) */
  "MOIM",
  "TRADE",
  "DELIVERY",
  /** telRING 목록 `/community-messenger` — 대화방·통화 화면은 MESSENGER/CALL 로 계속 가림 (Owner 2026-12-01) */
  "TELRING",
  "DELIVERY_OWNER",
  "ADMIN",
  "MYPAGE",
] as const;
export type PlatformPopupTargetSurface = (typeof PLATFORM_POPUP_TARGET_SURFACES)[number];

/**
 * Surfaces where a campaign may show when eligible (GLOBAL expands to these).
 * Critical ops are NOT surfaces — they are runtime gates.
 */
export const PLATFORM_POPUP_CONSUMER_SURFACES = [
  "HOME",
  "COMMUNITY",
  "MOIM",
  "TRADE",
  "DELIVERY",
  "TELRING",
  "DELIVERY_OWNER",
  "ADMIN",
  "MYPAGE",
] as const;
export type PlatformPopupConsumerSurface = (typeof PLATFORM_POPUP_CONSUMER_SURFACES)[number];

/**
 * 「전체(GLOBAL)」가 덮는 영역 — 계약 §3 (`docs/dibay-global-popup-ad-product-contract-lock.md`):
 * 커뮤니티·거래·배달·내정보. 배달 오너·어드민은 기본 제외이고, 어드민이 직접 골랐을 때만 노출한다
 * (광고 감사 G-3 · Owner 「권장안대로 진행」 2026-11-03).
 */
export const PLATFORM_POPUP_GLOBAL_SURFACES = [
  /** 홈이 생기기 전 `/`·`/home` 은 COMMUNITY 로 판정되어 「전체」에 들어 있었다 — 같은 동작 유지 */
  "HOME",
  "COMMUNITY",
  /** 모임은 예전에 COMMUNITY 로 판정되어 「전체」에 들어 있었다 — 같은 동작 유지. telRING 은 직접 고를 때만 */
  "MOIM",
  "TRADE",
  "DELIVERY",
  "MYPAGE",
] as const satisfies readonly PlatformPopupConsumerSurface[];

/** Always-excluded (never selectable advertising targets). */
export const PLATFORM_POPUP_EXCLUDED_SURFACES = [
  "MESSENGER",
  "CALL",
  "PAYMENT",
  "ORDER_CRITICAL",
] as const;
export type PlatformPopupExcludedSurface = (typeof PLATFORM_POPUP_EXCLUDED_SURFACES)[number];

/**
 * Legacy resolver label — not a DB/target surface.
 * Compat: map any residual OWNER_OPS meaning → DELIVERY_OWNER.
 */
export const PLATFORM_POPUP_LEGACY_OWNER_OPS_SURFACE = "OWNER_OPS" as const;

export type PlatformPopupResolvedSurface =
  | PlatformPopupConsumerSurface
  | PlatformPopupExcludedSurface
  | typeof PLATFORM_POPUP_LEGACY_OWNER_OPS_SURFACE
  | "UNKNOWN";

export type PlatformPopupActorRole = "owner" | "admin" | "system" | "payment";
