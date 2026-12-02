/**
 * 주문 고객 reader — `admin_store_order_buyers_page` (read-only, service_role). Maps only; computes no money.
 * 함수가 운영 DB 에 없으면 `rpc_missing` (API = 503) — 다른 조회로 대신하지 않는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ADMIN_ORDER_BUYERS_PAGE_RPC,
  ADMIN_ORDER_BUYERS_TABS,
  adminOrderBuyersRpcArgs,
  isAdminBuyerUserId,
  mapAdminOrderBuyerRow,
  type AdminOrderBuyersPageResult,
  type AdminOrderBuyersQuery,
  type AdminOrderBuyersTab,
} from "@/lib/admin/store-orders/admin-store-order-buyers-contract";
import { loadAdminUserLabels } from "@/lib/admin/store-orders/load-admin-store-order-detail";

export type AdminOrderBuyersOutcome<T> =
  | { ok: true; result: T }
  | { ok: false; error: "rpc_missing" | "query_failed"; message: string };

function isRpcMissing(message: string, code: string | undefined): boolean {
  const m = message.toLowerCase();
  if (code === "PGRST202" || code === "42883") return true;
  return m.includes(ADMIN_ORDER_BUYERS_PAGE_RPC) && (m.includes("could not find the function") || m.includes("does not exist"));
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
};

export async function loadAdminOrderBuyersPage(
  sb: SupabaseClient,
  q: AdminOrderBuyersQuery
): Promise<AdminOrderBuyersOutcome<AdminOrderBuyersPageResult>> {
  const { data, error } = await sb.rpc(ADMIN_ORDER_BUYERS_PAGE_RPC, adminOrderBuyersRpcArgs(q));
  if (error) {
    const message = error.message ?? "query_failed";
    return { ok: false, error: isRpcMissing(message, (error as { code?: string }).code) ? "rpc_missing" : "query_failed", message };
  }
  const o = (data ?? {}) as Record<string, unknown>;
  const countsRaw = (o.tab_counts ?? {}) as Record<string, unknown>;
  const tabCounts = Object.fromEntries(ADMIN_ORDER_BUYERS_TABS.map((t) => [t, num(countsRaw[t])])) as Record<AdminOrderBuyersTab, number>;
  return {
    ok: true,
    result: {
      asOf: typeof o.as_of === "string" && o.as_of ? o.as_of : new Date().toISOString(),
      total: num(o.total),
      page: q.page,
      pageSize: q.pageSize,
      tabCounts,
      rows: Array.isArray(o.rows) ? (o.rows as Record<string, unknown>[]).map(mapAdminOrderBuyerRow) : [],
    },
  };
}

/** 고객별 주문 화면 제목용 — 고객 이름(닉네임 → 아이디 → 짧은 id). 함수 없이 회원 표만 읽는다. */
export async function loadAdminOrderBuyerLabel(
  sb: SupabaseClient,
  buyerUserId: string
): Promise<{ ok: true; label: string } | { ok: false; error: "invalid_id" }> {
  const id = buyerUserId.trim().toLowerCase();
  if (!isAdminBuyerUserId(id)) return { ok: false, error: "invalid_id" };
  const labels = await loadAdminUserLabels(sb, [id]);
  return { ok: true, label: labels.get(id) ?? "" };
}
