/**
 * 돈 처리 목록 (단일 정의) — 어드민 재감사 v2 §4-1 · 결정 1 「돈 = 재무 권한 하나」.
 * 서버 가드 `requireAdminMoneyAction`(admin-money-actions.ts)·화면 버튼 판정·정적 시험이 같은 목록을 쓴다.
 * Client-safe (서버 모듈 import 없음).
 */
import type { AdminPermissionKey } from "@/lib/types/admin-staff";

/** 돈 처리 권한 키 — 하나뿐이다. 예전 `point` 보유자 인정은 `admin-permission-implication.ts` 가 정한다. */
export const ADMIN_MONEY_PERMISSION_KEY: AdminPermissionKey = "finance";

/** 화면 버튼 판정용 경로 (`useAdminRouteAction`) — 접근표에서 `finance` 를 요구한다. */
export const ADMIN_MONEY_ACTION_ROUTE = "/admin/finance/money-actions";

export const ADMIN_MONEY_ACTIONS = {
  /** 매장 Coin 출금 지급 완료 — `coin_withdrawal_mark_paid` */
  coinWithdrawalPay: { auditAction: "coin_withdrawal.mark_paid", rpcs: ["coin_withdrawal_mark_paid"] },
  /** 매장 Coin 출금 반려(잔액 되돌림) — `coin_withdrawal_reject` */
  coinWithdrawalReject: { auditAction: "coin_withdrawal.reject", rpcs: ["coin_withdrawal_reject"] },
  /** Cash 충전 승인 — `approve_business_cash_charge_request` */
  businessCashChargeApprove: {
    auditAction: "business_cash_charge.approve",
    rpcs: ["approve_business_cash_charge_request"],
  },
  /** Cash 충전 반려 — `reject_business_cash_charge_request` */
  businessCashChargeReject: {
    auditAction: "business_cash_charge.reject",
    rpcs: ["reject_business_cash_charge_request"],
  },
  /** 상품권 매장 지급 — `gift_certificate_admin_store_payout` */
  giftPayout: { auditAction: "gift_certificate.store_payout", rpcs: ["gift_certificate_admin_store_payout"] },
  /** 상품권 회수(정지)·되살림·유효기간 보정 — `gift_certificate_instance_*` */
  giftInstanceCorrective: {
    auditAction: "gift_certificate_instance.corrective",
    rpcs: [
      "gift_certificate_instance_suspend",
      "gift_certificate_instance_resume",
      "gift_certificate_instance_adjust_validity",
    ],
  },
  /** 회원 포인트 충전 승인 — `approve_user_point_charge_request_verified` */
  pointChargeApprove: {
    auditAction: "point_charge.approve",
    rpcs: ["approve_user_point_charge_request_verified"],
  },
  /** 회원 포인트 충전 반려 */
  pointChargeReject: { auditAction: "point_charge.reject", rpcs: [] },
  /** 회원 포인트 지급·회수(증감) — `admin_adjust_user_points` (중앙·마켓·회원 상세 같은 처리) */
  pointAdjust: { auditAction: "admin_point_adjust", rpcs: ["admin_adjust_user_points"] },
  /** 포인트 회수 정책 변경 — `point_reclaim_policies` */
  pointReclaimPolicy: { auditAction: "point_reclaim_policy.update", rpcs: [] },
  /** 배달 광고 반려(충전금 환불) — `admin_delivery_ad_reject_with_refund` */
  deliveryAdRejectRefund: {
    auditAction: "delivery_ad.reject_refund",
    rpcs: ["admin_delivery_ad_reject_with_refund"],
  },
  /** 배달 광고 종료(남은 충전금 환불) — `admin_delivery_ad_end_with_refund` */
  deliveryAdEndRefund: { auditAction: "delivery_ad.end_refund", rpcs: ["admin_delivery_ad_end_with_refund"] },
  /** 사장님 팝업 종료(환불) — `admin_platform_popup_owner_end_with_refund` */
  ownerPopupEndRefund: {
    auditAction: "owner_popup.end_refund",
    rpcs: ["admin_platform_popup_owner_end_with_refund"],
  },
  /** 상위노출(마켓·정보 공유)·피드 배너 진행 중 종료 — 운영 귀책이면 남은 기간 포인트 환급 (§4-1 「상위노출 종료 환불 3곳」) */
  promotionEndRefund: { auditAction: "promotion.end_refund", rpcs: [] },
  /** 광고·상위노출 삭제·종료 환급 — `admin_ad_delete` 가 환급 금액을 낼 때 */
  adDeleteRefund: { auditAction: "ad.delete_refund", rpcs: ["admin_ad_delete"] },
} as const satisfies Record<string, { auditAction: string; rpcs: readonly string[] }>;

export type AdminMoneyAction = keyof typeof ADMIN_MONEY_ACTIONS;

/** 돈 DB 함수 이름 — 이 이름을 직접 부르는 관리자 route 는 돈 가드를 써야 한다 (정적 시험). */
export const ADMIN_MONEY_RPC_NAMES: readonly string[] = Array.from(
  new Set(Object.values(ADMIN_MONEY_ACTIONS).flatMap((a) => a.rpcs as readonly string[]))
);
