/**
 * Owner Event/Promotion REQUEST SSOT (OWNED promotion).
 * Not public Event. Not paid Ads. Not Distribution authority.
 */

export const PLATFORM_EVENT_OWNER_REQUEST_STATUSES = [
  "draft",
  "submitted",
  "under_review",
  "revision_required",
  "approved",
  "rejected",
  "cancelled",
] as const;
export type PlatformEventOwnerRequestStatus =
  (typeof PLATFORM_EVENT_OWNER_REQUEST_STATUSES)[number];

export const PLATFORM_EVENT_OWNER_ADMIN_ACTIONS = [
  "start_review",
  "approve",
  "reject",
  "revision_required",
] as const;
export type PlatformEventOwnerAdminAction =
  (typeof PLATFORM_EVENT_OWNER_ADMIN_ACTIONS)[number];

export const PLATFORM_EVENT_OWNER_DESTINATION_TYPES = [
  "store",
  "product",
  "internal_page",
  "external_url",
] as const;
export type PlatformEventOwnerDestinationType =
  (typeof PLATFORM_EVENT_OWNER_DESTINATION_TYPES)[number];

/** Suggested channels — never Admin final Distribution. */
export type PlatformEventOwnerRequestedChannels = {
  popup: boolean;
  banner: boolean;
  push: boolean;
  bell: boolean;
};

export type PlatformEventOwnerRequestRow = {
  id: string;
  ownerUserId: string;
  storeId: string;
  /** 매장 이름 (`stores.store_name`) — 어드민 목록·상세가 붙여 읽는다(플랫폼 감사 v3 §3-2). 없으면 null. */
  storeName?: string | null;
  requestStatus: PlatformEventOwnerRequestStatus;
  title: string;
  subtitle: string | null;
  heroImageUrl: string | null;
  heroImagePath: string | null;
  body: string | null;
  benefitTitle: string | null;
  benefitBody: string | null;
  requestedStartsAt: string | null;
  requestedEndsAt: string | null;
  timezone: string;
  destinationType: PlatformEventOwnerDestinationType;
  destinationTarget: string;
  requestedChannels: PlatformEventOwnerRequestedChannels;
  rejectionReason: string | null;
  revisionReason: string | null;
  platformEventId: string | null;
  approveIdempotencyKey: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export function isPlatformEventOwnerRequestStatus(
  v: string
): v is PlatformEventOwnerRequestStatus {
  return (PLATFORM_EVENT_OWNER_REQUEST_STATUSES as readonly string[]).includes(v);
}

export function isPlatformEventOwnerAdminAction(
  v: string
): v is PlatformEventOwnerAdminAction {
  return (PLATFORM_EVENT_OWNER_ADMIN_ACTIONS as readonly string[]).includes(v);
}

/** Operator-facing labels (i18n keys live in catalog). */
export function ownerRequestStatusLabelKey(
  status: PlatformEventOwnerRequestStatus
): string {
  switch (status) {
    case "draft":
      return "owner_event_promo_status_draft";
    case "submitted":
    case "under_review":
      return "owner_event_promo_status_review";
    case "revision_required":
      return "owner_event_promo_status_revision";
    case "approved":
      return "owner_event_promo_status_approved";
    case "rejected":
      return "owner_event_promo_status_rejected";
    case "cancelled":
      return "owner_event_promo_status_cancelled";
  }
}

/**
 * 「처리 대기」 = 관리자가 손대야 하는 신청 (제출 · 심사 중) — 상수 하나 (재감사 2026-12-02).
 * 목록 거름 `status=pending` · 플랫폼 운영 홈 숫자 칸이 같은 값을 쓴다.
 */
export const OWNER_EVENT_PROMO_PENDING_STATUSES = ["submitted", "under_review"] as const;

/** 대기 상태 두 값 (화면 거름에는 따로 두지 않고 `pending` 하나로 보인다) */
export function isOwnerEventPromoPendingStatus(v: string): boolean {
  return (OWNER_EVENT_PROMO_PENDING_STATUSES as readonly string[]).includes(v);
}

/**
 * 목록 상태 거름 값 정리 — `pending` 과 하위 호환 쉼표 값 `submitted,under_review`(순서 무관)는 같은 뜻 → `pending`.
 * 그 밖의 값은 그대로 (빈 값 = 전체).
 */
export function normalizeOwnerEventPromoStatusFilter(raw: string | null | undefined): string {
  const v = String(raw ?? "").trim();
  if (!v) return "";
  if (v === "pending") return "pending";
  if (v.includes(",")) {
    const parts = [...new Set(v.split(",").map((x) => x.trim()).filter(Boolean))].sort();
    const want = [...OWNER_EVENT_PROMO_PENDING_STATUSES].sort();
    if (parts.length === want.length && parts.every((x, i) => x === want[i])) return "pending";
  }
  return v;
}
