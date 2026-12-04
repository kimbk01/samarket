import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 매장 여러 곳의 「쓸 수 있는 상품권 매출」을 한 번에 (재감사 v2 §5-6 — 예전 매장마다 RPC).
 * DB 함수 `gift_certificate_store_revenue_available_many` 는 단건 함수 `gift_certificate_store_revenue_available` 를
 * 매장마다 그대로 부른다 → 계산 정의는 1곳. 읽지 못한 매장은 0 (예전 목록과 같은 표시).
 * 배열 함수는 마이그레이션 20271204224000 — 웹 반영 전에 운영 DB 에 적용한다(배포 계약 「운영 DB: 적용 완료」).
 */
export async function loadGiftStoreRevenueAvailableMap(
  sb: SupabaseClient,
  storeIds: readonly string[]
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ids = [...new Set(storeIds.map((s) => String(s ?? "").trim()).filter(Boolean))];
  if (ids.length === 0) return out;
  const { data, error } = await sb.rpc("gift_certificate_store_revenue_available_many", { p_store_ids: ids });
  if (error || !Array.isArray(data)) return out;
  for (const row of data as Array<{ store_id?: string | null; available?: number | string | null }>) {
    const sid = String(row.store_id ?? "").trim();
    if (!sid) continue;
    out.set(sid, Math.trunc(Number(row.available) || 0));
  }
  return out;
}
