import type { FeeReliefSchedule } from "@/lib/stores/fee-relief/fee-relief-contract";
/**
 * 매장 허브 요약 (§3) — 화면·서버 공용 타입 (클라이언트 안전, 서버 모듈 import 없음).
 * 로더: load-store-hub-summary.ts · API: GET /api/admin/stores/[id]/hub-summary
 */

export type StoreHubAuditEntry = {
  id: string;
  action: string;
  actorType: string;
  actorLabel: string | null;
  reason: string | null;
  createdAt: string;
};

export type StoreHubReliefRef = {
  id: string;
  nameKo: string;
  nameEn: string;
  kind: "free" | "rate";
  reliefFeePercent: number | null;
  startsAt: string;
  /** 제외 끝 — 화면은 `formatReliefEndInclusive` (끝 − 1초). */
  endsAt: string;
};

export type StoreHubSummary = {
  owner: {
    status: string | null;
    sanctionCount: number | null;
    lastSanction: { action: string; createdAt: string } | null;
  } | null;
  ads: { active: number; pending: number } | null;
  cash: { balanceMinor: number | null; pendingCharges: number | null } | null;
  coin: { balance: number | null } | null;
  /**
   * 이번 달(부과일 기준, PHT) 수수료 — 정산 원장과 같은 SQL(`store_commission_breakdown`, group store) 한 행.
   * 부과 = 원래 부과(`fee_charged_minor`), 순수수료 = 부과 − 환급 − 미납 취소. 미납 = SQL `store_cash_position`.
   */
  commission: {
    /** 기간 [fromIso, toIso) — `resolveStoreCommissionPeriod("this_month")` (정산 화면 기본과 같음). */
    monthFromIso: string;
    monthToIso: string;
    monthChargedMinor: number;
    monthNetMinor: number;
    monthStandardFeeMinor: number;
    monthReliefMinor: number;
    monthNetReliefMinor: number;
    outstandingMinor: number;
    outstandingCount: number;
    reviewRequired: number;
  } | null;
  /** 지금 적용 요율·다음 일정 (`store_fee_relief_schedule`). 읽기 실패 = null. */
  /** 사장님 정산 카드·홈 띠와 같은 일정 객체 그대로 — 기간 계산도 같은 함수(fee-relief-owner-display) */
  feeSchedule: FeeReliefSchedule | null;
  inquiries: { open: number; total: number } | null;
  recentAudit: StoreHubAuditEntry[] | null;
};
