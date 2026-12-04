/**
 * P0-D — ADMIN_Q actionable status SSOT (next-action owner proven).
 *
 * NOT the same as display/KPI pending families (e.g. BUSINESS_OPS_PENDING_APPROVAL).
 * ADMIN_Q = Admin is the next actor on the workload.
 */

/** New apply + admin actively reviewing — NOT revision_requested (Owner waits). */
export const ADMIN_ACTIONABLE_STORE_APPROVAL = ["pending", "under_review"] as const;

/** Trade reports — admin must act (aligned with admin dashboard aggregate RPC). */
export const TRADE_REPORT_ADMIN_ACTIONABLE = ["pending", "reviewing"] as const;

export const STORE_REPORT_ADMIN_ACTIONABLE = ["open"] as const;

export const COMMUNITY_REPORT_ADMIN_ACTIONABLE = ["open", "reviewing"] as const;

/*
 * ── 처리 대기 상태 목록 단일 정의 (재감사 v2 §3 결함 11 · 2026-12-04) ──
 * 처리 대기 숫자(DB 함수 인자)·목록 화면 기본 거름·대시보드·재무 처리 대기가 모두 이 상수를 쓴다.
 * 같은 값을 다른 파일에 글자로 다시 적지 않는다 — `lib/admin/__tests__/admin-queue-status-single-definition.test.ts` 가 막는다.
 */

/** 회원 포인트 충전 `point_charge_requests.request_status` — 관리자가 승인·반려할 것 (on_hold 도 관리자 결정) */
export const POINT_CHARGE_ADMIN_ACTIONABLE = ["pending", "waiting_confirm", "on_hold"] as const;
/** 매장 Cash 충전 `business_cash_charge_requests.status` */
export const CASH_CHARGE_ADMIN_ACTIONABLE = ["PENDING"] as const;
/** Coin 출금 `coin_withdrawal_requests.status` */
export const COIN_WITHDRAWAL_ADMIN_ACTIONABLE = ["REQUESTED"] as const;
/** 매장 수수료 환불 검토 `store_sale_fee_obligations.adjustment_status` */
export const SETTLEMENT_REVIEW_ADMIN_ACTIONABLE = ["review_required"] as const;
/** 메신저 신고 `community_messenger_reports.status` */
export const MESSENGER_REPORT_ADMIN_ACTIONABLE = ["received", "reviewing"] as const;
/** 모임 신고 `moim_reports.status` (모임 신고 목록 「처리 대기」 = 이 두 값) */
export const MOIM_REPORT_ADMIN_ACTIONABLE = ["received", "reviewing"] as const;
/** 옛 거래 채팅 신고 `chat_reports.status` */
export const LEGACY_CHAT_REPORT_ADMIN_ACTIONABLE = ["received", "triaging", "escalated"] as const;
/**
 * 배달 운영 알림 `delivery_operation_alert_events.event_status` = 목록 기본 탭 (muted 는 소리만 끈 미종결 건).
 * 감사 2026-11-24: 숫자는 muted 를 빼고 목록은 넣어 어긋났다.
 */
export const DELIVERY_ALERT_ADMIN_ACTIONABLE = ["open", "acknowledged", "muted"] as const;
/** 배달 광고 파트너 가입 `delivery_ad_partner_memberships.status` */
export const PARTNER_MEMBERSHIP_ADMIN_ACTIONABLE = ["PENDING_REVIEW"] as const;

/**
 * Store settlement rows the admin must still pay out (scheduled → processing → paid; held = admin decision).
 * Same set as the settlements list `unpaid_only=1` filter.
 */
export const SETTLEMENT_ADMIN_ACTIONABLE_STATUSES = ["scheduled", "processing", "held"] as const;

/** Closed store orders — never Admin Q workload, whatever flags remain on the row. */
export const STORE_ORDER_CLOSED_STATUSES = ["completed", "cancelled", "refunded"] as const;

/**
 * Store order request statuses decided by the STORE OWNER (3단계, docs/store-order-cancel-refund-decision-ssot.md):
 * cancel_requested → approve (cancelled) / reject (restore); refund_requested → refunded / reject.
 * Owner work — never Admin Q workload (the admin may still intervene from the order detail).
 */
export const STORE_ORDER_OWNER_DECISION_STATUSES = ["cancel_requested", "refund_requested"] as const;

/** Statuses excluded from the Admin Q order queue whatever flags remain on the row: closed + owner decisions. */
export const STORE_ORDER_ADMIN_QUEUE_EXCLUDED_STATUSES = [
  ...STORE_ORDER_CLOSED_STATUSES,
  ...STORE_ORDER_OWNER_DECISION_STATUSES,
] as const;

export function isAdminActionableStoreApproval(status: string): boolean {
  return (ADMIN_ACTIONABLE_STORE_APPROVAL as readonly string[]).includes(String(status ?? "").trim());
}

export function isAdminActionableTradeReport(status: string): boolean {
  return (TRADE_REPORT_ADMIN_ACTIONABLE as readonly string[]).includes(String(status ?? "").trim());
}

export function isAdminActionableStoreReport(status: string): boolean {
  return (STORE_REPORT_ADMIN_ACTIONABLE as readonly string[]).includes(String(status ?? "").trim());
}

export function isAdminActionableCommunityReport(status: string): boolean {
  return (COMMUNITY_REPORT_ADMIN_ACTIONABLE as readonly string[]).includes(String(status ?? "").trim());
}
