/**
 * 결제·환불 내역 「이번 달 합계」 서버 읽기 (광고 설계 v4 6-9 · 읽기 전용 · service role).
 * 목록과 같은 광고 행 거름식(POINT_AD_BASE_OR · CASH_AD_ENTRY_KINDS = 광고 행 부분 색인 조건)에 그 달 기간만 더해 금액 칸만 읽는다.
 * 한 원장에서 최대 5,000행 — 넘으면 `truncated` (화면 「일부만 셈」). 쓰기 없음.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CASH_AD_ENTRY_KINDS, POINT_AD_BASE_OR, withFeedAdCaptureAmount } from "@/lib/admin/ads-console/c2/payments-model";
import { loadFeedAdCaptureHoldAmounts } from "@/lib/admin/ads-console/c2/payments-capture-holds-server";
import {
  AD_PAYMENTS_MONTH_ROW_CAP,
  phtMonthRange,
  sumCashLedgerRows,
  sumPointLedgerRows,
  type AdPaymentMonthSummary,
} from "@/lib/admin/ads-console/c2/payments-month";

export async function loadAdPaymentsMonthSummary(sb: SupabaseClient, month: string | null): Promise<AdPaymentMonthSummary> {
  const range = phtMonthRange(month);
  const [p, c] = await Promise.all([
    sb
      .from("point_ledger")
      .select("entry_type, amount, related_type, related_id")
      .or(POINT_AD_BASE_OR)
      .gte("created_at", range.fromIso)
      .lt("created_at", range.toIso)
      .order("created_at", { ascending: false })
      .range(0, AD_PAYMENTS_MONTH_ROW_CAP - 1),
    sb
      .from("business_cash_ledger")
      .select("entry_kind, amount_minor, meta")
      .in("entry_kind", [...CASH_AD_ENTRY_KINDS])
      .gte("created_at", range.fromIso)
      .lt("created_at", range.toIso)
      .order("created_at", { ascending: false })
      .range(0, AD_PAYMENTS_MONTH_ROW_CAP - 1),
  ]);
  if (p.error) throw new Error(p.error.message || "point_ledger_read_failed");
  if (c.error) throw new Error(c.error.message || "business_cash_ledger_read_failed");
  const pRaw = (p.data ?? []) as Array<{ entry_type: string; amount: number; related_type: string; related_id: string }>;
  // 회원 배너 확정 행(금액 0) = 짝 보류 금액으로 센다(광고 감사 2026-12-01)
  const holds = await loadFeedAdCaptureHoldAmounts(sb, pRaw);
  const pRows = pRaw.map((r) => withFeedAdCaptureAmount(r, holds));
  const cRows = (c.data ?? []) as Array<{ entry_kind: string; amount_minor: number; meta?: unknown }>;
  return {
    month: range.month,
    point: sumPointLedgerRows(pRows),
    cash: sumCashLedgerRows(cRows),
    truncated: pRows.length >= AD_PAYMENTS_MONTH_ROW_CAP || cRows.length >= AD_PAYMENTS_MONTH_ROW_CAP,
  };
}
