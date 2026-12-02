/**
 * 정산-2 (DIPICK 감사 v2 2026-12-02): 고객지원 「정산 참조」(reference_type STORE_SETTLEMENT) → 그 건의 매장·주문으로 거른 수수료 원장.
 *
 * reference_id = 레거시 `store_settlements.id` (support-reference-authority.ts 검증표). 화면 쪽에서는 id 만으로
 * 매장·주문을 알 수 없으므로, 링크는 서버 조회 화면 `/admin/store-settlements/reference/<id>` 로 보내고
 * 그 화면이 `store_settlements(store_id, order_id)` → `store_orders.order_no` 를 읽어
 * `/admin/store-settlements?store_id=…&order_no=…` (AdminStoreCommissionLedgerPage 가 읽는 주소 조건)로 넘긴다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export const SUPPORT_SETTLEMENT_REFERENCE_PATH = "/admin/store-settlements/reference";

/** 고객지원 링크 — 서버 조회 화면 */
export function supportSettlementReferenceHref(settlementId: string): string {
  return `${SUPPORT_SETTLEMENT_REFERENCE_PATH}/${encodeURIComponent(settlementId.trim())}`;
}

/** 수수료 원장(수수료 내역·검토) — 매장·주문번호로 거름. 값이 없는 조건은 넣지 않는다. */
export function settlementReferenceLedgerHref(input: { storeId?: string | null; orderNo?: string | null }): string {
  const qs = new URLSearchParams();
  qs.set("tab", "ledger");
  const storeId = (input.storeId ?? "").trim();
  const orderNo = (input.orderNo ?? "").trim();
  if (storeId) qs.set("store_id", storeId);
  if (orderNo) qs.set("order_no", orderNo);
  return `/admin/store-settlements?${qs.toString()}`;
}

export type SettlementReferenceLookup =
  | { ok: true; storeId: string; orderNo: string | null }
  | { ok: false; error: "not_found" | "lookup_failed" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 서버 전용 조회 (service-role 클라이언트를 받는다 — 호출 화면이 관리자 권한을 먼저 확인). */
export async function lookupSettlementReference(
  sb: SupabaseClient,
  settlementId: string
): Promise<SettlementReferenceLookup> {
  const id = settlementId.trim();
  if (!UUID_RE.test(id)) return { ok: false, error: "not_found" };
  const st = await sb.from("store_settlements").select("store_id, order_id").eq("id", id).maybeSingle();
  if (st.error) return { ok: false, error: "lookup_failed" };
  const row = st.data as { store_id?: unknown; order_id?: unknown } | null;
  const storeId = row?.store_id ? String(row.store_id) : "";
  if (!storeId) return { ok: false, error: "not_found" };
  const orderId = row?.order_id ? String(row.order_id) : "";
  if (!orderId) return { ok: true, storeId, orderNo: null };
  const so = await sb.from("store_orders").select("order_no").eq("id", orderId).maybeSingle();
  if (so.error) return { ok: true, storeId, orderNo: null };
  const orderNo = (so.data as { order_no?: unknown } | null)?.order_no;
  return { ok: true, storeId, orderNo: orderNo ? String(orderNo) : null };
}
