/**
 * 미납 수수료 단일 정의 (어드민 감사 5단계 G4 · 2026-12-03) — 수수료 내역·검토(DIPICK)와 같은
 * `store_commission_ledger_page(p_state='outstanding')`. 미납 화면(`/api/admin/finance/outstanding`)과
 * 재무 관제(`loadFinanceControlPlane`)가 같은 인자·같은 합계 읽기를 쓴다 (예전 `admin_finance_outstanding_sums` 대체).
 * 기준 = 검토 필요 행 제외 · 남은 금액 > 0 · 주문·매장이 있는 행. 수수료 금액은 읽기만 한다.
 */
import { STORE_COMMISSION_RPC } from "@/lib/stores/commission/store-commission-contract";
import type { OutstandingSums } from "@/lib/finance/admin-finance-period-sums";

export const OUTSTANDING_LEDGER_RPC = STORE_COMMISSION_RPC.ledgerPage;

/** 매장 하나(또는 전체 = null) · 기간 전체 · 미납 상태. 합계만 필요하면 limit 1. */
export function outstandingLedgerArgs(input: { storeId: string | null; limit: number; offset: number }) {
  return {
    p_store_ids: input.storeId ? [input.storeId] : null,
    p_from: null,
    p_to: null,
    p_state: "outstanding",
    p_order_no: null,
    p_limit: input.limit,
    p_offset: input.offset,
  };
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** 함수 결과 `summary` → 화면 합계 (Fee Due = 순수수료 `net_commission_minor`). 모양이 다르면 null. */
export function outstandingSumsFromLedgerSummary(summary: unknown): OutstandingSums | null {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) return null;
  const s = summary as Record<string, unknown>;
  if (s.count == null) return null;
  return {
    count: Math.trunc(num(s.count)),
    dueMinor: num(s.net_commission_minor),
    paidMinor: num(s.fee_paid_minor),
    outstandingMinor: num(s.fee_outstanding_minor),
  };
}
