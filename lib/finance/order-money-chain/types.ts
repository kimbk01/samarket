/**
 * STEP 2 — OrderMoneyChain shared read model.
 * Items = sales composition display only. Fee/Coin = order-level canonical. No fake item allocation.
 */
export type OrderMoneyChainItem = {
  id: string;
  productId: string | null;
  title: string;
  qty: number;
  subtotal: number;
};

export type OrderMoneyChainEvent = {
  id: string;
  at: string;
  kind:
    | "ORDER_COMPLETED"
    | "SALE_FEE"
    | "SALE_FEE_OBLIGATION"
    | "SALE_FEE_SETTLEMENT"
    | "SALE_EARN"
    | "CONVERT"
    | "REFUND"
    | "REVERSAL"
    | "OTHER";
  wallet: "SETTLEMENT" | "CASH" | "COIN" | "INFO";
  label: string;
  amount: number | null;
  amountMinor: number | null;
  sourceTable: string;
  sourceId: string;
  relatedOrderId: string;
  href: string | null;
};

export type OrderMoneyChain = {
  orderId: string;
  orderNo: string;
  storeId: string;
  storeName: string;
  ownerId: string | null;
  date: string | null;
  orderStatus: string | null;
  items: OrderMoneyChainItem[];
  financial: {
    currency: "PHP";
    gross: number;
    settlementNet: number | null;
    /**
     * 수수료 숫자의 출처 (감면 작업 S11 · 2026-11-30): `obligation` = 수수료 의무 행(SSOT) ·
     * `none` = 의무 행 없음 (옛 `store_settlements` 값은 `legacyReference` 에 참고로만).
     */
    feeSource: "obligation" | "none";
    /** 적용 요율 (감면 후) — 의무 행 `fee_snapshot.applied.fee_percent` (없으면 정상 요율). */
    feeRateSnapshot: number | null;
    /** 정상 요율 (감면 전) — 의무 행 `fee_snapshot.fee_percent`. */
    normalFeePercent: number | null;
    /** 정상 수수료 — `standard_fee_minor` (의무 행 없으면 null). */
    standardFeeMinor: number | null;
    /** 부과 수수료 (원래) — `original_fee_due_minor` (의무 행 없으면 null). */
    feeChargedMinor: number | null;
    /** 감면액 — `relief_minor` (0 = 감면 없음). */
    reliefMinor: number;
    /** 적용된 감면 이름 (부과 순간 고정 스냅샷) — 없으면 null. */
    relief: { nameKo: string; nameEn: string } | null;
    /** 순수수료 = 환급·미납 취소 뒤 (`fee_due_minor`) — 의무 행 없으면 0. */
    feeDue: number;
    feeDueMinor: number;
    cashFeePaid: number;
    cashFeePaidMinor: number;
    outstandingFee: number;
    outstandingFeeMinor: number;
    coinEarned: number;
    refundAmount: number;
    settlementStatus: string | null;
    settlementId: string | null;
    obligationId: string | null;
    /** 옛 정산 기록(`store_settlements`) 값 — 화면은 「참고」 로만 표시, 합계·판정에 쓰지 않는다. */
    legacyReference: null | {
      feeRatePercent: number | null;
      /** 옛 스냅샷의 수수료 합(요율분 + 고정 + 배달 수입) — 참고. */
      feeMinor: number;
      settlementNet: number | null;
    };
  };
  timeline: OrderMoneyChainEvent[];
  adminOrderHref: string;
  ownerOrderHref: string | null;
};
