/**
 * STEP 3 — StoreStatement shared aggregates (currency-separated; no Point ads in Cash).
 * Composes existing ledgers — no parallel balance.
 */
export type StoreStatement = {
  storeId: string;
  storeName: string;
  ownerId: string | null;
  currency: "PHP";
  fromIso: string;
  toIso: string;
  sales: {
    orders: number;
    gross: number;
    /** 순수수료 (부과 − Cash 환급 − 미납 취소) — `store_commission_breakdown.net_commission_minor`. */
    settlementFee: number;
    /** 부과 수수료 (환급·취소 전 원래 부과) — `fee_charged_minor` (= `original_fee_due_minor` 합). */
    feeCharged: number;
    /** 정상 수수료 (감면 없을 때) — `standard_fee_minor`. */
    standardFee: number;
    /** 감면액 — `relief_minor`. */
    relief: number;
    /** 순감면액 (감면 − 취소·환불 주문 감면) — `net_relief_minor`. */
    netRelief: number;
    /** 지금 미납 합계 (기간과 무관 · SQL `store_cash_position`). 읽기 실패 = null. */
    outstanding: number | null;
  };
  coin: {
    opening: number;
    earned: number;
    converted: number;
    withdrawn: number;
    adjustment: number;
    closing: number;
  };
  cash: {
    openingMinor: number;
    topupMinor: number;
    fromConversionMinor: number;
    refundMinor: number;
    saleFeeMinor: number;
    adSpendMinor: number;
    partnerSpendMinor: number;
    outstandingCollectionMinor: number;
    adjustmentCreditMinor: number;
    adjustmentDebitMinor: number;
    closingMinor: number;
  };
  /** Discrepancy flags from reconciliation — never hide. */
  discrepancies: string[];
};
