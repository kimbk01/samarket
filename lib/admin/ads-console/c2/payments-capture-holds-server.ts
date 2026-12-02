/**
 * 광고 감사 2026-12-01 — 회원 배너 확정 행(금액 0)의 짝 보류 금액 읽기. 보류는 다른 달일 수 있어 날짜 없이 id 로 읽는다.
 * 읽기 전용 · 실패하면 던진다(합계를 조용히 0 으로 두지 않는다).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { feedAdCaptureRequestIdOf } from "@/lib/admin/ads-console/c2/payments-model";

export async function loadFeedAdCaptureHoldAmounts(
  sb: SupabaseClient,
  rows: ReadonlyArray<{ entry_type: string; related_id: string; amount: number }>
): Promise<Map<string, number>> {
  const ids = [...new Set(rows.map(feedAdCaptureRequestIdOf).filter((x): x is string => Boolean(x)))];
  const out = new Map<string, number>();
  if (!ids.length) return out;
  const { data, error } = await sb
    .from("point_ledger")
    .select("related_id, amount")
    .eq("entry_type", "ad_hold")
    .in("related_id", ids.map((id) => `hold:${id}`));
  if (error) throw new Error(error.message || "point_ledger_hold_read_failed");
  for (const r of (data ?? []) as Array<{ related_id: string; amount: number }>) {
    const id = String(r.related_id ?? "").replace(/^hold:/, "");
    if (id) out.set(id, (out.get(id) ?? 0) + Math.abs(Number(r.amount) || 0));
  }
  return out;
}
