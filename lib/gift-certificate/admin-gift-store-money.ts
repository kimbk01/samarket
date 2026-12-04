import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import {
  aggregateGiftRevenuePendingRecognized,
  isRedemptionRecognizedFromLedger,
} from "@/lib/gift-certificate/gift-revenue-recognition";
import { GIFT_TABLES } from "@/lib/gift-certificate/gift-certificate-schema";
import { GIFT_RAIL_PAYOUTS_TABLE } from "@/lib/gift-certificate/gift-rail-payout";
import { adminGiftFetchByIds } from "@/lib/gift-certificate/admin-gift-full-scan";
import { loadGiftStoreRevenueAvailableMap } from "@/lib/gift-certificate/admin-gift-revenue-available";

/**
 * 어드민 상품권 매장별 금액 — 단일 정의 (재감사 v2 §5-6 잔여 · 플랫폼 감사 v3 §3-4).
 *
 * 예전(`stores/route.ts` 의 `storeMoneySnapshot`)은 매장마다 질의 약 10번(쓸 수 있는 매출 RPC·지급 요약 RPC 포함)을
 * **차례로** 돌아 쪽 20곳이면 약 200번이었다. 이제 매장 묶음으로 표마다 1벌(`in("store_id", …)` · 1,000행씩 끝까지)
 * + 쓸 수 있는 매출 배열 함수 1번이다 — 매장 수와 무관.
 * - 쓸 수 있는 매출 = DB `gift_certificate_store_revenue_available`(배열 함수가 단건 함수를 그대로 부름 · 정의 1곳).
 * - 지급 합계·건수 = `gift_certificate_store_payouts` 의 sum(amount)·count(*) — DB `gift_certificate_store_payout_summary` 의
 *   paid_out·payout_count 와 같은 식(운영 정의 2026-12-04 pg_get_functiondef 확인). 읽지 못하면 예전처럼 0.
 * 다른 표 읽기 실패는 예전과 같이 예외(처리기 500).
 */
export type AdminGiftStoreMoney = {
  availableRevenue: number;
  giftRailPaidOut: number;
  giftRailPayoutCount: number;
  storeCashBalance: number;
  openRecoveryAmount: number;
  pendingMerchantNet: number;
  recognizedMerchantNet: number;
  redeemedGross: number;
  pendingGross: number;
  recognizedGross: number;
  cashOutHold: number;
  cashOutRequested: number;
  cashOutPaid: number;
  storeCashConversionPending: number;
  storeCashConverted: number;
  outstandingBalance: number;
  issuedInstances: number;
  activeProducts: number;
};

type Row = Record<string, unknown>;

function s(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function n(v: unknown): number {
  return Math.trunc(Number(v) || 0);
}

function groupByStore(rows: readonly Row[]): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  for (const r of rows) {
    const sid = s(r.store_id);
    if (!sid) continue;
    const list = out.get(sid) ?? [];
    list.push(r);
    out.set(sid, list);
  }
  return out;
}

export async function loadAdminGiftStoreMoneyMap(
  sb: SupabaseClient,
  storeIdsInput: readonly string[]
): Promise<Map<string, AdminGiftStoreMoney>> {
  const storeIds = [...new Set(storeIdsInput.map(s).filter(Boolean))];
  const out = new Map<string, AdminGiftStoreMoney>();
  if (storeIds.length === 0) return out;

  /** 표마다 모양이 달라 PostgREST 제네릭을 쓰면 타입 추론이 끝없이 깊어진다 — 쓰는 메서드만 가진 구조 타입. */
  type Q = {
    in: (col: string, vals: readonly string[]) => Q;
    eq: (col: string, val: unknown) => Q;
    order: (col: string) => Q;
    range: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: PostgrestError | null }>;
  };
  const byIds = async (table: string, select: string, narrow?: (q: Q) => Q): Promise<Row[]> => {
    const r = await adminGiftFetchByIds<Row>(storeIds, (batch, from, to) => {
      let q = (sb.from(table).select(select) as unknown as Q).in("store_id", batch);
      if (narrow) q = narrow(q);
      return q.order("id").range(from, to);
    });
    if (!r.ok) throw new Error(r.error);
    return r.rows;
  };

  const [avail, cashAccounts, recoveryRows, cashOuts, conversions, redemptions, ledgerRows, activeProducts, instances, payouts] =
    await Promise.all([
      loadGiftStoreRevenueAvailableMap(sb, storeIds),
      sb.from(GIFT_TABLES.storeCashAccounts).select("store_id, balance").in("store_id", storeIds),
      byIds(GIFT_TABLES.storeCashRecoveryObligations, "id, store_id, amount_remaining, status", (q) =>
        q.in("status", ["OPEN", "PARTIALLY_CLEARED"])
      ),
      byIds(GIFT_TABLES.cashOutRequests, "id, store_id, amount, status"),
      byIds(GIFT_TABLES.conversionRequests, "id, store_id, amount, status"),
      byIds(GIFT_TABLES.redemptions, "id, store_id, redeemed_amount, platform_fee_amount, merchant_net_amount, reversed"),
      byIds(GIFT_TABLES.revenueLedger, "id, store_id, redemption_id, entry_type, amount", (q) =>
        q.in("entry_type", ["REVENUE_AVAILABLE", "RECOGNITION_CORRECTION", "REVERSED"])
      ),
      byIds(GIFT_TABLES.products, "id, store_id", (q) => q.eq("active", true)),
      byIds(GIFT_TABLES.instances, "id, store_id, remaining_balance, status"),
      byIds(GIFT_RAIL_PAYOUTS_TABLE, "id, store_id, amount").catch(() => [] as Row[]),
    ]);

  const cashByStore = new Map<string, number>();
  for (const r of ((cashAccounts.error ? [] : cashAccounts.data) ?? []) as Row[]) {
    const sid = s(r.store_id);
    if (sid && !cashByStore.has(sid)) cashByStore.set(sid, n(r.balance));
  }
  const recoveryBy = groupByStore(recoveryRows);
  const cashOutBy = groupByStore(cashOuts);
  const conversionBy = groupByStore(conversions);
  const redemptionBy = groupByStore(redemptions);
  const ledgerBy = groupByStore(ledgerRows);
  const productBy = groupByStore(activeProducts);
  const instanceBy = groupByStore(instances);
  const payoutBy = groupByStore(payouts);

  for (const sid of storeIds) {
    const ledgerByRedemption = new Map<string, Array<{ entry_type: string; amount: number }>>();
    for (const lr of ledgerBy.get(sid) ?? []) {
      const rid = s(lr.redemption_id);
      if (!rid) continue;
      const list = ledgerByRedemption.get(rid) ?? [];
      list.push({ entry_type: s(lr.entry_type), amount: n(lr.amount) });
      ledgerByRedemption.set(rid, list);
    }
    const split = aggregateGiftRevenuePendingRecognized(
      (redemptionBy.get(sid) ?? []).map((r) => ({
        reversed: r.reversed === true,
        recognized: isRedemptionRecognizedFromLedger(ledgerByRedemption.get(s(r.id)) ?? []),
        redeemedAmount: n(r.redeemed_amount),
        platformFeeAmount: n(r.platform_fee_amount),
        merchantNetAmount: n(r.merchant_net_amount),
      }))
    );

    let cashOutHold = 0;
    let cashOutRequested = 0;
    let cashOutPaid = 0;
    for (const r of cashOutBy.get(sid) ?? []) {
      const amt = n(r.amount);
      const st = s(r.status).toUpperCase();
      if (st === "REQUESTED") cashOutRequested += amt;
      else if (st === "APPROVED") cashOutHold += amt;
      else if (st === "PAID") cashOutPaid += amt;
    }

    let conversionPending = 0;
    let conversionConverted = 0;
    for (const r of conversionBy.get(sid) ?? []) {
      const amt = n(r.amount);
      const st = s(r.status).toUpperCase();
      if (st === "REQUESTED") conversionPending += amt;
      else if (st === "APPROVED" || st === "COMPLETED") conversionConverted += amt;
    }

    const openRecovery = (recoveryBy.get(sid) ?? []).reduce((sum, r) => sum + Math.max(0, n(r.amount_remaining)), 0);

    let outstanding = 0;
    let issued = 0;
    for (const r of instanceBy.get(sid) ?? []) {
      issued += 1;
      const st = s(r.status);
      if (st === "ACTIVE" || st === "PARTIALLY_REDEEMED" || st === "GIFT_LOCKED") {
        outstanding += Math.max(0, n(r.remaining_balance));
      }
    }

    const myPayouts = payoutBy.get(sid) ?? [];
    out.set(sid, {
      availableRevenue: avail.get(sid) ?? 0,
      giftRailPaidOut: Math.max(0, myPayouts.reduce((sum, r) => sum + n(r.amount), 0)),
      giftRailPayoutCount: myPayouts.length,
      storeCashBalance: cashByStore.get(sid) ?? 0,
      openRecoveryAmount: openRecovery,
      pendingMerchantNet: split.pendingMerchantNet,
      recognizedMerchantNet: split.recognizedMerchantNet,
      redeemedGross: split.pendingGross + split.recognizedGross,
      pendingGross: split.pendingGross,
      recognizedGross: split.recognizedGross,
      cashOutHold,
      cashOutRequested,
      cashOutPaid,
      storeCashConversionPending: conversionPending,
      storeCashConverted: conversionConverted,
      outstandingBalance: outstanding,
      issuedInstances: issued,
      activeProducts: (productBy.get(sid) ?? []).length,
    });
  }
  return out;
}
