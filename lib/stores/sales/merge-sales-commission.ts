/**
 * 사장님 매출 줄 + 수수료 버킷 합치기 (감면 작업 S6 · 2026-11-30).
 *
 * 결함: 매출 줄(`store_sales_period_summary`, 주문 시각)이 없는 날/달에 부과된 수수료(`store_commission_breakdown`,
 * 부과 시각)는 합계에는 들어가고 줄에서는 빠졌다 → 줄 합 ≠ 합계.
 * 수정: 수수료 버킷도 줄로 만든다 (매출 칸은 0). 두 숫자 모두 SQL 이 낸 값을 옮길 뿐 TS 에서 금액을 계산하지 않는다.
 * 순서는 SQL 매출 줄과 같은 최신순(bucket 내림차순).
 */
import type { StoreSalesBucket, StoreSalesTotals } from "@/lib/stores/sales/store-sales-period";
import type { StoreCommissionBreakdownRow } from "@/lib/stores/commission/load-store-commission-ledger";

export type StoreSalesRowWithCommission = StoreSalesBucket & {
  /** 같은 날/달 순수수료 (부과 시각 기준 · 정산 화면과 같은 함수) */
  netCommissionMinor: number;
  /** 같은 날/달 순감면액 (감면 − 취소·환불 주문 감면) */
  netReliefMinor: number;
};

export type StoreSalesTotalsWithCommission = StoreSalesTotals & {
  netCommissionMinor: number;
  netReliefMinor: number;
};

function emptySalesBucket(bucket: string): StoreSalesBucket {
  return {
    bucket,
    createdCount: 0,
    cancelledCount: 0,
    completedCount: 0,
    grossSalesPhp: 0,
    refundedCount: 0,
    refundedPhp: 0,
    netSalesPhp: 0,
    avgOrderValuePhp: 0,
  };
}

export function mergeSalesWithCommission(
  sales: { totals: StoreSalesTotals; rows: StoreSalesBucket[] },
  commission: readonly Pick<StoreCommissionBreakdownRow, "bucket" | "netCommissionMinor" | "netReliefMinor">[]
): { totals: StoreSalesTotalsWithCommission; rows: StoreSalesRowWithCommission[] } {
  const feeByBucket = new Map<string, { net: number; relief: number }>();
  let totalNet = 0;
  let totalRelief = 0;
  for (const c of commission) {
    totalNet += c.netCommissionMinor;
    totalRelief += c.netReliefMinor;
    if (!c.bucket) continue;
    const prev = feeByBucket.get(c.bucket) ?? { net: 0, relief: 0 };
    feeByBucket.set(c.bucket, { net: prev.net + c.netCommissionMinor, relief: prev.relief + c.netReliefMinor });
  }
  const byBucket = new Map<string, StoreSalesBucket>();
  for (const r of sales.rows) byBucket.set(r.bucket, r);
  for (const b of feeByBucket.keys()) if (!byBucket.has(b)) byBucket.set(b, emptySalesBucket(b));
  const rows = [...byBucket.values()]
    .sort((a, b) => b.bucket.localeCompare(a.bucket))
    .map((r) => {
      const fee = feeByBucket.get(r.bucket);
      return { ...r, netCommissionMinor: fee?.net ?? 0, netReliefMinor: fee?.relief ?? 0 };
    });
  return {
    totals: { ...sales.totals, netCommissionMinor: totalNet, netReliefMinor: totalRelief },
    rows,
  };
}
