/**
 * 주문번호 → 주문 (정확히 일치) — 주문별 금액 추적 찾기 (DIPICK 어드민 감사 v2 주문-2). Read-only.
 * 같은 번호가 여러 매장에 있으면 모두(상한 20) 돌려주고 화면이 고르게 한다. 매장 선택이 있으면 그 매장만.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export const ADMIN_ORDER_NO_RESOLVE_LIMIT = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AdminOrderNoMatch = { id: string; order_no: string; store_id: string; store_name: string; created_at: string };

export type ResolveAdminOrderNoOutcome =
  | { ok: true; matches: AdminOrderNoMatch[] }
  | { ok: false; error: "invalid_input" | "query_failed"; message?: string };

const s = (v: unknown): string => (typeof v === "string" ? v : "");

export async function resolveAdminStoreOrderNo(
  sb: SupabaseClient,
  input: { orderNo: string; storeId?: string | null }
): Promise<ResolveAdminOrderNoOutcome> {
  const orderNo = input.orderNo.trim().slice(0, 80);
  const storeId = input.storeId?.trim() || null;
  if (!orderNo) return { ok: false, error: "invalid_input" };
  if (storeId && !UUID_RE.test(storeId)) return { ok: false, error: "invalid_input" };

  // 주문 ID 를 넣었으면 그 주문 하나 (매장 선택과 다르면 없음)
  let q = UUID_RE.test(orderNo)
    ? sb.from("store_orders").select("id, order_no, store_id, created_at").eq("id", orderNo.toLowerCase())
    : sb.from("store_orders").select("id, order_no, store_id, created_at").eq("order_no", orderNo);
  if (storeId) q = q.eq("store_id", storeId);
  const { data, error } = await q.order("created_at", { ascending: false }).limit(ADMIN_ORDER_NO_RESOLVE_LIMIT);
  if (error) return { ok: false, error: "query_failed", message: dbErrorCode("load_failed", "[resolve-admin-store-order-no]", error) };
  const rows = (data ?? []) as Record<string, unknown>[];
  const storeIds = [...new Set(rows.map((r) => s(r.store_id)).filter(Boolean))];
  const names = new Map<string, string>();
  if (storeIds.length) {
    const st = await sb.from("stores").select("id, store_name").in("id", storeIds);
    if (st.error) return { ok: false, error: "query_failed", message: dbErrorCode("load_failed", "[resolve-admin-store-order-no]", st.error) };
    for (const r of (st.data ?? []) as Record<string, unknown>[]) names.set(s(r.id), s(r.store_name));
  }
  return {
    ok: true,
    matches: rows.map((r) => ({
      id: s(r.id),
      order_no: s(r.order_no),
      store_id: s(r.store_id),
      store_name: names.get(s(r.store_id)) ?? "",
      created_at: s(r.created_at),
    })),
  };
}
