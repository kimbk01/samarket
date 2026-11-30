/**
 * Store commission + Cash ledger readers — ONE server computation for Admin
 * (/admin/store-settlements) and Owner (/stores/owner/settlements).
 * Rows, states, totals and period balances are computed in SQL; this module only maps them.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAdminActorNames } from "@/lib/admin/load-admin-actor-names";
import {
  STORE_COMMISSION_RPC,
  type BusinessCashLedgerKind,
  type StoreCashPosition,
  type StoreCommissionAdjustmentRecordDecision,
  type StoreCommissionAdjustmentStatus,
  type StoreCommissionChargeStage,
  type StoreCommissionLedgerFilterState,
  type StoreCommissionRowState,
  type StorePayoutClass,
} from "@/lib/stores/commission/store-commission-contract";
import { loadStoreCashPositions } from "@/lib/stores/commission/store-commission-writer";

export type StoreCommissionLedgerRow = {
  obligationId: string;
  orderId: string;
  orderNo: string;
  orderStatus: string;
  paymentMethod: string | null;
  /** 배달·픽업 구분 (`store_orders.fulfillment_type`) — 주문 상태 한국어 표기용. 못 읽으면 null */
  fulfillmentType?: string | null;
  storeId: string;
  storeName: string;
  chargeStage: StoreCommissionChargeStage;
  chargedAt: string;
  /** 주문이 들어온 시각 (`store_orders.created_at`) — 표시용. 감면·정산 기준은 부과 시각(chargedAt). */
  orderCreatedAt: string | null;
  commissionBasePhp: number;
  /** 정상 요율 (감면 전, 부과 순간의 정책). */
  feePercent: number | null;
  /** 실제 적용 요율 (감면 후). 감면이 없으면 feePercent 와 같다. 스냅샷 없는 옛 행은 null. */
  appliedFeePercent: number | null;
  /** 정상 수수료 (감면 없을 때) — `standard_fee_minor`. 항상 feeChargedMinor + reliefMinor. */
  standardFeeMinor: number;
  /** 감면액 — `relief_minor` (0 = 감면 없음). */
  reliefMinor: number;
  /** 적용된 감면 규칙 (부과 순간 고정 스냅샷). */
  relief: null | { id: string; nameKo: string; nameEn: string; kind: "free" | "rate"; reliefFeePercent: number | null };
  /** 순감면액에서 빠지는 행 (주문 최종 취소·환불 + 매장 순수수료 0) — SQL 계산. */
  reliefVoided: boolean;
  /** Frozen policy snapshot at charge time (null for legacy rows charged before snapshots). */
  feeBreakdown: {
    policyName: string | null;
    scope: string | null;
    percentFeePhp: number;
    fixedFeePhp: number;
    deliveryIncomePhp: number;
  } | null;
  /** Fee as charged (never rewritten by a refund). */
  feeChargedMinor: number;
  /** Paid from Cash and still kept by the platform. */
  feePaidMinor: number;
  feeOutstandingMinor: number;
  state: StoreCommissionRowState;
  adjustmentStatus: StoreCommissionAdjustmentStatus;
  adjustmentTrigger: "cancelled" | "refunded" | null;
  reviewFlaggedAt: string | null;
  decision: null | {
    id: string;
    decision: StoreCommissionAdjustmentRecordDecision;
    approvedMinor: number;
    cashRefundMinor: number;
    outstandingCancelMinor: number;
    reason: string;
    adminUserId: string | null;
    /** 관리자 화면만 — 처리 관리자 닉네임 (사장님 응답은 `withoutAdminActors` 로 id·이름 제거) */
    adminUserName?: string | null;
    decidedAt: string;
  };
};

/** 사장님 응답 — 수수료 결정 처리 관리자 id 를 내보내지 않는다 (화면은 「운영팀」) */
export function withoutAdminActors(rows: StoreCommissionLedgerRow[]): StoreCommissionLedgerRow[] {
  return rows.map((r) =>
    r.decision ? { ...r, decision: { ...r.decision, adminUserId: null, adminUserName: null } } : r
  );
}

/** 관리자 응답 — 처리 관리자 닉네임을 붙인다 */
export async function withAdminActorNames(
  sb: SupabaseClient,
  rows: StoreCommissionLedgerRow[]
): Promise<StoreCommissionLedgerRow[]> {
  const names = await loadAdminActorNames(sb, rows.map((r) => r.decision?.adminUserId));
  return rows.map((r) =>
    r.decision?.adminUserId
      ? { ...r, decision: { ...r.decision, adminUserName: names.get(r.decision.adminUserId) ?? null } }
      : r
  );
}

export type StoreCommissionLedgerSummary = {
  count: number;
  commissionBasePhp: number;
  feeChargedMinor: number;
  feePaidMinor: number;
  feeOutstandingMinor: number;
  cashRefundedMinor: number;
  outstandingCancelledMinor: number;
  /** charged − cash refunded − outstanding cancelled. */
  netCommissionMinor: number;
  reviewCount: number;
  reviewFeeMinor: number;
  /** charged = paid + outstanding + refunded + cancelled (computed in SQL). */
  reconciles: boolean;
  /** 정상 수수료 합 (감면 전). */
  standardFeeMinor: number;
  /** 감면액 합. */
  reliefMinor: number;
  /** 그중 취소·환불 주문 감면 (순감면에서 뺌). */
  reliefVoidedMinor: number;
  /** 순감면액 = 감면액 − 취소·환불 주문 감면. */
  netReliefMinor: number;
  reliefCount: number;
  /** 무료 감면(부과 0) 행 수 — 「부과 n건(무료 감면 m건 포함)」. */
  reliefFreeCount: number;
  /** 수수료 없음(정상 0 — 0% 업종 등) 행 수 — 부과 건수에 들어가므로 따로 알린다. */
  noFeeCount: number;
  reliefVoidedCount: number;
  /** 정상 = 부과 + 감면 (computed in SQL). */
  reliefReconciles: boolean;
};

export type StoreCommissionLedgerPage = {
  rows: StoreCommissionLedgerRow[];
  totalRows: number;
  summary: StoreCommissionLedgerSummary;
};

export type StoreCashLedgerRow = {
  id: string;
  storeId: string;
  storeName: string;
  kind: BusinessCashLedgerKind | string;
  direction: "credit" | "debit";
  amountMinor: number;
  balanceAfterMinor: number;
  relatedType: string;
  relatedId: string;
  orderId: string | null;
  actorType: string;
  createdAt: string;
};

export type StoreCashLedgerPage = {
  rows: StoreCashLedgerRow[];
  totalRows: number;
  openingMinor: number;
  closingMinor: number;
  creditMinor: number;
  debitMinor: number;
  byKind: Record<string, number>;
  /**
   * Stores whose live balance ≠ Σ ledger (balance changed outside the ledger in the past).
   * For these stores opening/closing (ledger sums) do not equal the account balance.
   */
  ledgerMismatchStoreIds: string[];
};

type Range = { fromIso: string | null; toIso: string | null };

function int(n: unknown): number {
  const v = Math.trunc(Number(n) || 0);
  return Number.isFinite(v) ? v : 0;
}

function num(n: unknown): number | null {
  if (n == null) return null;
  const v = Number(n);
  return Number.isFinite(v) ? v : null;
}

function snapString(v: unknown): string | null {
  return v == null || v === "" ? null : String(v);
}

function projectRelief(v: unknown): StoreCommissionLedgerRow["relief"] {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!o.id) return null;
  return {
    id: String(o.id),
    nameKo: String(o.name_ko ?? ""),
    nameEn: String(o.name_en ?? ""),
    kind: o.kind === "rate" ? "rate" : "free",
    reliefFeePercent: num(o.relief_fee_percent),
  };
}

function projectRow(r: Record<string, unknown>): StoreCommissionLedgerRow {
  const snap = (r.fee_snapshot ?? null) as Record<string, unknown> | null;
  const stage = String(r.charge_stage ?? "completed") as StoreCommissionChargeStage;
  return {
    obligationId: String(r.id),
    orderId: String(r.order_id),
    orderNo: String(r.order_no ?? "").trim() || String(r.order_id).slice(0, 8),
    orderStatus: String(r.order_status ?? ""),
    paymentMethod: r.buyer_payment_method ? String(r.buyer_payment_method) : null,
    storeId: String(r.store_id),
    storeName: String(r.store_name ?? ""),
    chargeStage: stage,
    chargedAt: String(r.created_at ?? ""),
    orderCreatedAt: r.order_created_at ? String(r.order_created_at) : null,
    commissionBasePhp: int(r.confirmed_revenue_php),
    feePercent: num(snap?.fee_percent),
    appliedFeePercent: num((snap?.applied as Record<string, unknown> | undefined)?.fee_percent ?? snap?.fee_percent),
    standardFeeMinor: int(r.standard_fee_minor ?? r.fee_charged),
    reliefMinor: int(r.relief_minor),
    relief: projectRelief(snap?.relief),
    reliefVoided: r.relief_voided === true,
    feeBreakdown: snap
      ? {
          policyName: snapString(snap.policy_name ?? (snap.policy as Record<string, unknown> | undefined)?.policy_name),
          scope: snapString(snap.scope ?? (snap.policy as Record<string, unknown> | undefined)?.scope),
          percentFeePhp: int(snap.platform_fee_php),
          fixedFeePhp: int(snap.fixed_fee_php),
          deliveryIncomePhp: int(snap.delivery_income_php),
        }
      : null,
    feeChargedMinor: int(r.fee_charged),
    feePaidMinor: int(r.fee_paid_minor),
    feeOutstandingMinor: int(r.fee_outstanding_minor),
    state: String(r.state) as StoreCommissionRowState,
    adjustmentStatus: String(r.adjustment_status ?? "none") as StoreCommissionAdjustmentStatus,
    adjustmentTrigger:
      r.adjustment_trigger === "cancelled" || r.adjustment_trigger === "refunded" ? r.adjustment_trigger : null,
    reviewFlaggedAt: r.review_flagged_at ? String(r.review_flagged_at) : null,
    decision: r.adj_id
      ? {
          id: String(r.adj_id),
          decision: String(r.adj_decision) as StoreCommissionAdjustmentRecordDecision,
          approvedMinor: int(r.adj_approved),
          cashRefundMinor: int(r.adj_cash),
          outstandingCancelMinor: int(r.adj_cancel),
          reason: String(r.adj_reason ?? ""),
          adminUserId: r.adj_admin ? String(r.adj_admin) : null,
          decidedAt: String(r.adj_at ?? ""),
        }
      : null,
  };
}

function projectSummary(s: Record<string, unknown> | null | undefined): StoreCommissionLedgerSummary {
  const v = s ?? {};
  return {
    count: int(v.count),
    commissionBasePhp: int(v.commission_base_php),
    feeChargedMinor: int(v.fee_charged_minor),
    feePaidMinor: int(v.fee_paid_minor),
    feeOutstandingMinor: int(v.fee_outstanding_minor),
    cashRefundedMinor: int(v.cash_refunded_minor),
    outstandingCancelledMinor: int(v.outstanding_cancelled_minor),
    netCommissionMinor: int(v.net_commission_minor),
    reviewCount: int(v.review_count),
    reviewFeeMinor: int(v.review_fee_minor),
    reconciles: v.reconciles !== false,
    standardFeeMinor: int(v.standard_fee_minor ?? v.fee_charged_minor),
    reliefMinor: int(v.relief_minor),
    reliefVoidedMinor: int(v.relief_voided_minor),
    netReliefMinor: int(v.net_relief_minor),
    reliefCount: int(v.relief_count),
    reliefFreeCount: int(v.relief_free_count),
    noFeeCount: int(v.no_fee_count),
    reliefVoidedCount: int(v.relief_voided_count),
    reliefReconciles: v.relief_reconciles !== false,
  };
}

/** `storeIds = null` → every store (Admin only). */
export async function loadStoreCommissionLedgerPage(
  sb: SupabaseClient,
  input: Range & {
    storeIds: readonly string[] | null;
    state: StoreCommissionLedgerFilterState;
    orderNo: string | null;
    limit: number;
    offset: number;
  }
): Promise<StoreCommissionLedgerPage> {
  const { data, error } = await sb.rpc(STORE_COMMISSION_RPC.ledgerPage, {
    p_store_ids: input.storeIds ? [...input.storeIds] : null,
    p_from: input.fromIso,
    p_to: input.toIso,
    p_state: input.state,
    p_order_no: input.orderNo,
    p_limit: input.limit,
    p_offset: input.offset,
  });
  if (error) throw new Error(error.message);
  const body = (data ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]) : [];
  return {
    rows: await attachFulfillmentTypes(sb, rows.map(projectRow)),
    totalRows: int(body.total),
    summary: projectSummary(body.summary as Record<string, unknown>),
  };
}

/**
 * 주문 상태를 한국어로 표기하려면 배달·픽업 구분이 필요한데 수수료 DB 함수 결과에는 없다 →
 * 이 쪽의 주문만 한 번 더 읽어 붙인다 (쪽당 1회 · DB 변경 없음 · 실기 O-2 발견 결함 1).
 * 읽기 실패는 표기만 덜 자세해질 뿐(배달 기준) 목록은 그대로.
 */
async function attachFulfillmentTypes(
  sb: SupabaseClient,
  rows: StoreCommissionLedgerRow[]
): Promise<StoreCommissionLedgerRow[]> {
  const ids = [...new Set(rows.map((r) => r.orderId).filter(Boolean))];
  if (ids.length === 0) return rows;
  const { data, error } = await sb.from("store_orders").select("id, fulfillment_type").in("id", ids);
  if (error || !data) return rows;
  const byId = new Map(
    (data as Array<{ id: string; fulfillment_type: string | null }>).map((o) => [String(o.id), o.fulfillment_type ?? null])
  );
  return rows.map((r) => ({ ...r, fulfillmentType: byId.get(r.orderId) ?? null }));
}

export async function loadStoreCashLedgerPage(
  sb: SupabaseClient,
  input: Range & {
    storeIds: readonly string[] | null;
    kinds: readonly string[];
    limit: number;
    offset: number;
  }
): Promise<StoreCashLedgerPage> {
  const { data, error } = await sb.rpc(STORE_COMMISSION_RPC.cashLedgerPage, {
    p_store_ids: input.storeIds ? [...input.storeIds] : null,
    p_from: input.fromIso,
    p_to: input.toIso,
    p_kinds: input.kinds.length ? [...input.kinds] : null,
    p_limit: input.limit,
    p_offset: input.offset,
  });
  if (error) throw new Error(error.message);
  const b = (data ?? {}) as Record<string, unknown>;
  const opening = int(b.opening_minor);
  const closing = int(b.closing_minor);
  const credit = int(b.credit_minor);
  const debit = int(b.debit_minor);
  const byKindRaw = (b.by_kind ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(b.rows) ? (b.rows as Record<string, unknown>[]) : [];
  return {
    rows: rows.map((r) => ({
      id: String(r.id),
      storeId: String(r.store_id),
      storeName: String(r.store_name ?? ""),
      kind: String(r.entry_kind),
      direction: r.direction === "credit" ? "credit" : "debit",
      amountMinor: int(r.amount_minor),
      balanceAfterMinor: int(r.balance_after_minor),
      relatedType: String(r.related_type ?? ""),
      relatedId: String(r.related_id ?? ""),
      orderId: r.order_id ? String(r.order_id) : null,
      actorType: String(r.actor_type ?? ""),
      createdAt: String(r.created_at ?? ""),
    })),
    totalRows: int(b.total),
    openingMinor: opening,
    closingMinor: closing,
    creditMinor: credit,
    debitMinor: debit,
    byKind: Object.fromEntries(Object.entries(byKindRaw).map(([k, v]) => [k, int(v)])),
    ledgerMismatchStoreIds: Array.isArray(b.ledger_mismatch_store_ids)
      ? (b.ledger_mismatch_store_ids as unknown[]).map(String)
      : [],
  };
}

export type StoreCommissionBreakdownRow = {
  bucket: string;
  label: string | null;
  count: number;
  commissionBasePhp: number;
  feeChargedMinor: number;
  feePaidMinor: number;
  feeOutstandingMinor: number;
  cashRefundedMinor: number;
  outstandingCancelledMinor: number;
  netCommissionMinor: number;
  /** 감면 (부과 시각 기준 버킷) — 정상 = 부과 + 감면, 순감면 = 감면 − 취소·환불 주문 감면 */
  standardFeeMinor: number;
  reliefMinor: number;
  reliefVoidedMinor: number;
  netReliefMinor: number;
  reliefCount: number;
};

/** Day / month buckets are Asia/Manila calendar dates (computed in SQL). */
export async function loadStoreCommissionBreakdown(
  sb: SupabaseClient,
  input: Range & { storeIds: readonly string[] | null; group: "day" | "month" | "store" }
): Promise<StoreCommissionBreakdownRow[]> {
  const { data, error } = await sb.rpc(STORE_COMMISSION_RPC.breakdown, {
    p_store_ids: input.storeIds ? [...input.storeIds] : null,
    p_from: input.fromIso,
    p_to: input.toIso,
    p_group: input.group,
  });
  if (error) throw new Error(error.message);
  const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  return rows.map((r) => ({
    bucket: String(r.bucket ?? ""),
    label: r.label != null ? String(r.label) : null,
    count: int(r.count),
    commissionBasePhp: int(r.commission_base_php),
    feeChargedMinor: int(r.fee_charged_minor),
    feePaidMinor: int(r.fee_paid_minor),
    feeOutstandingMinor: int(r.fee_outstanding_minor),
    cashRefundedMinor: int(r.cash_refunded_minor),
    outstandingCancelledMinor: int(r.outstanding_cancelled_minor),
    netCommissionMinor: int(r.net_commission_minor),
    standardFeeMinor: int(r.standard_fee_minor ?? r.fee_charged_minor),
    reliefMinor: int(r.relief_minor),
    reliefVoidedMinor: int(r.relief_voided_minor),
    netReliefMinor: int(r.net_relief_minor),
    reliefCount: int(r.relief_count),
  }));
}

export type StorePlatformPayableSummary = {
  orders: number;
  directCollectedPhp: number;
  platformHeldPhp: number;
  heldPaidByCoinPhp: number;
  /** D-2 option A: Coin rail owes only the platform-funded coupon. */
  coinDuePhp: number;
  /** Gift redemptions (gross) owed on the gift-certificate revenue rail — never Coin. */
  giftRailPhp: number;
  /** Gift merchant net — paid via the admin gift payout. */
  giftRailNetPhp: number;
  giftFeePhp: number;
  giftRailOrders: number;
  /** Platform → stores = gift rail net + Coin due. */
  platformOwesPhp: number;
  /** Coin rail still unpaid (platform coupon not yet minted). */
  payablePhp: number;
  payableOrders: number;
  coinOverCredit: number;
  /** Orders whose sale Coin was minted before the stage-2 cutoff (preserved as is, D-5). */
  legacyPreservedOrders: number;
  /** Gift rail now (not date-filtered): available to pay out / already paid out. */
  giftRailAvailablePhp: number;
  giftRailPaidOutPhp: number;
  legacyOpenSettlementPhp: number;
  legacyOpenSettlementCount: number;
  legacyManualPaidPhp: number;
  legacyManualPaidCount: number;
};

export type StorePlatformPayableRow = {
  orderId: string;
  orderNo: string;
  storeId: string;
  storeName: string;
  createdAt: string;
  /** 완료 시각 — 지급 기간의 기준 (DB `store_orders.completed_at`, 2026-11-03 사장님 매출 1단계) */
  completedAt: string;
  paymentMethod: string | null;
  directPhp: number;
  heldPhp: number;
  coinMinted: number;
  heldPaidByCoinPhp: number;
  coinDuePhp: number;
  giftRailPhp: number;
  giftRailNetPhp: number;
  giftFeePhp: number;
  platformOwesPhp: number;
  payablePhp: number;
  coinOverCredit: number;
  legacyPreserved: boolean;
  legacySettlementStatus: string | null;
  legacyNetPhp: number;
  payoutClass: StorePayoutClass;
};

/** payable = this rail's obligations · exceptions = Coin over-credit / legacy manual payouts · all = every completed order. */
export type StorePayableView = "payable" | "exceptions" | "all";

export function parseStorePayableView(raw: string | null | undefined): StorePayableView {
  return raw === "all" || raw === "exceptions" ? raw : "payable";
}

export type StorePlatformPayablePage = {
  summary: StorePlatformPayableSummary;
  totalRows: number;
  rows: StorePlatformPayableRow[];
};

/** Completed orders classified by who holds the money (SQL `store_platform_payable_page`). */
export async function loadStorePlatformPayable(
  sb: SupabaseClient,
  input: Range & { storeIds: readonly string[] | null; view: StorePayableView; limit: number; offset: number }
): Promise<StorePlatformPayablePage> {
  const { data, error } = await sb.rpc(STORE_COMMISSION_RPC.payable, {
    p_store_ids: input.storeIds ? [...input.storeIds] : null,
    p_from: input.fromIso,
    p_to: input.toIso,
    p_view: input.view,
    p_limit: input.limit,
    p_offset: input.offset,
  });
  if (error) throw new Error(error.message);
  const b = (data ?? {}) as Record<string, unknown>;
  const s = (b.summary ?? {}) as Record<string, unknown>;
  const gr = (b.gift_rail ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(b.rows) ? (b.rows as Record<string, unknown>[]) : [];
  return {
    summary: {
      orders: int(s.orders),
      directCollectedPhp: int(s.direct_collected_php),
      platformHeldPhp: int(s.platform_held_php),
      heldPaidByCoinPhp: int(s.held_paid_by_coin_php),
      coinDuePhp: int(s.coin_due_php),
      giftRailPhp: int(s.gift_rail_php),
      giftRailNetPhp: int(s.gift_rail_net_php),
      giftFeePhp: int(s.gift_fee_php),
      giftRailOrders: int(s.gift_rail_orders),
      platformOwesPhp: int(s.platform_owes_php),
      payablePhp: int(s.payable_php),
      payableOrders: int(s.payable_orders),
      coinOverCredit: int(s.coin_over_credit),
      legacyPreservedOrders: int(s.legacy_preserved_orders),
      giftRailAvailablePhp: int(gr.available_php),
      giftRailPaidOutPhp: int(gr.paid_out_php),
      legacyOpenSettlementPhp: int(s.legacy_open_settlement_php),
      legacyOpenSettlementCount: int(s.legacy_open_settlement_count),
      legacyManualPaidPhp: int(s.legacy_manual_paid_php),
      legacyManualPaidCount: int(s.legacy_manual_paid_count),
    },
    totalRows: int(b.total),
    rows: rows.map((r) => ({
      orderId: String(r.order_id),
      orderNo: String(r.order_no ?? ""),
      storeId: String(r.store_id),
      storeName: String(r.store_name ?? ""),
      createdAt: String(r.created_at ?? ""),
      completedAt: String(r.completed_at ?? r.created_at ?? ""),
      paymentMethod: r.buyer_payment_method ? String(r.buyer_payment_method) : null,
      directPhp: int(r.direct_php),
      heldPhp: int(r.held_php),
      coinMinted: int(r.coin_minted),
      heldPaidByCoinPhp: int(r.held_paid_by_coin_php),
      coinDuePhp: int(r.coin_due_php),
      giftRailPhp: int(r.gift_rail_php),
      giftRailNetPhp: int(r.gift_rail_net_php),
      giftFeePhp: int(r.gift_fee_php),
      platformOwesPhp: int(r.platform_owes_php),
      payablePhp: int(r.payable_php),
      coinOverCredit: int(r.coin_over_credit),
      legacyPreserved: r.legacy_preserved === true,
      legacySettlementStatus: r.settlement_status ? String(r.settlement_status) : null,
      legacyNetPhp: int(r.legacy_net_php),
      payoutClass: String(r.class) as StorePayoutClass,
    })),
  };
}

export type StoreCommissionIntegrityReport = {
  obligations: number;
  /**
   * `violations`/`ids` = everything (values never corrected, D-5). FIN-08 R-D5: `legacyPreserved` = violations on
   * rows before the cutoff (classified only, not alerted) · `newViolations` = the rest (alerted).
   */
  checks: Record<string, { violations: number; ids: string[]; legacyPreserved: number; newViolations: number }>;
  originalUnknown: { count: number; ids: string[] };
};

export async function loadStoreCommissionIntegrity(
  sb: SupabaseClient,
  storeIds: readonly string[] | null
): Promise<StoreCommissionIntegrityReport> {
  const { data, error } = await sb.rpc(STORE_COMMISSION_RPC.integrity, {
    p_store_ids: storeIds ? [...storeIds] : null,
  });
  if (error) throw new Error(error.message);
  const b = (data ?? {}) as Record<string, unknown>;
  const checks: StoreCommissionIntegrityReport["checks"] = {};
  for (const [k, v] of Object.entries(b)) {
    if (k === "obligations" || k === "original_unknown" || !v || typeof v !== "object") continue;
    const c = v as { violations?: unknown; ids?: unknown; legacy_preserved?: unknown; new_violations?: unknown };
    const violations = int(c.violations);
    const legacyPreserved = int(c.legacy_preserved);
    checks[k] = {
      violations,
      ids: Array.isArray(c.ids) ? c.ids.map(String) : [],
      legacyPreserved,
      // DB before 20270603110200 has no classification → every violation counts as new.
      newViolations: c.new_violations == null ? violations : int(c.new_violations),
    };
  }
  const ou = (b.original_unknown ?? {}) as { count?: unknown; ids?: unknown };
  return {
    obligations: int(b.obligations),
    checks,
    originalUnknown: { count: int(ou.count), ids: Array.isArray(ou.ids) ? ou.ids.map(String) : [] },
  };
}

/** Positions + names for the stores in scope (Admin overview / Owner header). */
/**
 * 관리자 전체 매장 캐시 현황 대상 — 승인 매장 + 캐시 계정이 있는 매장.
 * `/api/admin/store-commission-ledger`(「미납 관리」)와 통합 대시보드가 같은 집합을 쓴다.
 */
/** 매장 캐시 현황 대상 상한 — 넘으면 잘린 합계 대신 오류. */
export const ADMIN_STORE_CASH_OVERVIEW_ID_LIMIT = 5000;

export async function loadAdminStoreCashOverviewIds(sb: SupabaseClient): Promise<string[]> {
  const [approved, accounts] = await Promise.all([
    sb.from("stores").select("id", { count: "exact" }).eq("approval_status", "approved").limit(ADMIN_STORE_CASH_OVERVIEW_ID_LIMIT),
    sb.from("business_cash_accounts").select("store_id", { count: "exact" }).limit(ADMIN_STORE_CASH_OVERVIEW_ID_LIMIT),
  ]);
  if (approved.error) throw new Error(approved.error.message);
  // 계정 조회 실패·상한 초과를 무시하면 「미납 관리」 합계가 일부 매장만 더한 값이 된다 → 오류로 올린다.
  if (accounts.error) throw new Error(accounts.error.message);
  if ((approved.count ?? 0) > ADMIN_STORE_CASH_OVERVIEW_ID_LIMIT || (accounts.count ?? 0) > ADMIN_STORE_CASH_OVERVIEW_ID_LIMIT) {
    throw new Error("store_cash_overview:too_many_stores");
  }
  return [
    ...new Set([
      ...(approved.data ?? []).map((s) => String((s as { id: string }).id)),
      ...(accounts.data ?? []).map((a) => String((a as { store_id: string }).store_id)),
    ]),
  ];
}

export async function loadStoreCashOverview(
  sb: SupabaseClient,
  storeIds: readonly string[]
): Promise<{ positions: StoreCashPosition[]; storeNames: Record<string, string> }> {
  const ids = [...new Set(storeIds.map((s) => s.trim()).filter(Boolean))];
  if (!ids.length) return { positions: [], storeNames: {} };
  const [positions, names] = await Promise.all([
    loadStoreCashPositions(sb, ids),
    sb.from("stores").select("id, store_name").in("id", ids),
  ]);
  const storeNames: Record<string, string> = {};
  for (const s of (names.data ?? []) as Array<{ id: string; store_name?: string | null }>) {
    storeNames[String(s.id)] = String(s.store_name ?? "").trim();
  }
  return { positions: ids.map((id) => positions.get(id)!).filter(Boolean), storeNames };
}
