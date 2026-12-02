/**
 * 상품권 사용 내역 검색 (플랫폼 감사 v3 §3-4 · 재감사 2026-12-02).
 *
 * 검색 대상 (예전 화면 검색과 같음 — 기능 후퇴 없음):
 * 상품권 번호 · 매장 이름 · 고객 이름(표시 이름·닉네임·이메일 → 그 고객의 주문) · 주문 번호(·주문 id) · 상품명(→ 그 상품의 상품권).
 *
 * 흔한 검색어는 맞는 id 가 수천 개가 된다. 한 질의에 다 넣으면 요청 주소가 너무 길어 실패하므로
 * id 를 200개 이하 묶음으로 나눠 사용 기록을 읽고(묶음마다 1,000행씩 끝까지), 합쳐서 중복을 빼고 최신순으로 정렬한다.
 * 쪽 자르기는 부르는 쪽(route)이 정렬된 결과에서 한다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminGiftIlikePattern } from "@/lib/gift-certificate/admin-gift-list-page";
import { adminGiftFetchAllRows, adminGiftFetchByIds } from "@/lib/gift-certificate/admin-gift-full-scan";
import { GIFT_TABLES } from "@/lib/gift-certificate/gift-certificate-schema";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `in()` 한 번에 넣는 id 수 상한 (주소 길이 한도 회피) */
export const ADMIN_GIFT_REDEMPTION_SEARCH_BATCH = 200;

export type AdminGiftRedemptionSearchMatch = {
  instanceIds: string[];
  storeIds: string[];
  orderIds: string[];
};

type IdRow = { id: string };

function idsOf(rows: readonly IdRow[]): string[] {
  return rows.map((x) => String(x.id ?? "")).filter(Boolean);
}

/** 검색어 → 맞는 상품권·매장·주문 id. 하나도 없으면 null. DB 오류는 throw. */
export async function resolveAdminGiftRedemptionSearch(
  sb: SupabaseClient,
  q: string
): Promise<AdminGiftRedemptionSearchMatch | null> {
  const pat = adminGiftIlikePattern(q);
  const all = async (table: string, col: string) => {
    const r = await adminGiftFetchAllRows<IdRow>((from, to) =>
      sb.from(table).select("id").ilike(col, pat).order("id").range(from, to)
    );
    if (!r.ok) throw new Error(r.error);
    return idsOf(r.rows);
  };
  const [inst, stores, orders, products, byName, byNick, byEmail] = await Promise.all([
    all(GIFT_TABLES.instances, "public_gift_number"),
    all("stores", "store_name"),
    all("store_orders", "order_no"),
    all(GIFT_TABLES.products, "title"),
    all("profiles", "display_name"),
    all("profiles", "nickname"),
    all("profiles", "email"),
  ]);
  const userIds = [...new Set([...byName, ...byNick, ...byEmail])];
  const [productInstances, customerOrders] = await Promise.all([
    adminGiftFetchByIds<IdRow>(
      products,
      (batch, from, to) => sb.from(GIFT_TABLES.instances).select("id").in("product_id", batch).order("id").range(from, to),
      ADMIN_GIFT_REDEMPTION_SEARCH_BATCH
    ),
    adminGiftFetchByIds<IdRow>(
      userIds,
      (batch, from, to) => sb.from("store_orders").select("id").in("user_id", batch).order("id").range(from, to),
      ADMIN_GIFT_REDEMPTION_SEARCH_BATCH
    ),
  ]);
  if (!productInstances.ok) throw new Error(productInstances.error);
  if (!customerOrders.ok) throw new Error(customerOrders.error);
  const orderIds = [...new Set([...orders, ...idsOf(customerOrders.rows)])];
  const trimmed = q.trim();
  if (UUID_RE.test(trimmed) && !orderIds.includes(trimmed.toLowerCase())) orderIds.push(trimmed.toLowerCase());
  const match: AdminGiftRedemptionSearchMatch = {
    instanceIds: [...new Set([...inst, ...idsOf(productInstances.rows)])],
    storeIds: [...new Set(stores)],
    orderIds,
  };
  if (!match.instanceIds.length && !match.storeIds.length && !match.orderIds.length) return null;
  return match;
}

export type AdminGiftRedemptionSearchRow = { id: string; created_at: string | null };

/**
 * 맞는 id 로 사용 기록을 묶음별로 모은다 — 중복 제거 · 최신순(created_at ↓, id ↓).
 * `reversed`: true = 취소 반영만 · false = 취소 반영 아닌 것만 · undefined = 전부.
 */
export async function collectAdminGiftRedemptionsForSearch(
  sb: SupabaseClient,
  match: AdminGiftRedemptionSearchMatch,
  opts: { reversed?: boolean } = {}
): Promise<{ ok: true; rows: AdminGiftRedemptionSearchRow[] } | { ok: false; error: string }> {
  const byColumn = async (column: "instance_id" | "store_id" | "order_id", ids: string[]) =>
    adminGiftFetchByIds<AdminGiftRedemptionSearchRow>(
      ids,
      (batch, from, to) => {
        let q = sb.from(GIFT_TABLES.redemptions).select("id, created_at").in(column, batch);
        if (opts.reversed !== undefined) q = q.eq("reversed", opts.reversed);
        return q.order("id").range(from, to);
      },
      ADMIN_GIFT_REDEMPTION_SEARCH_BATCH
    );
  const parts = await Promise.all([
    byColumn("instance_id", match.instanceIds),
    byColumn("store_id", match.storeIds),
    byColumn("order_id", match.orderIds),
  ]);
  const merged = new Map<string, AdminGiftRedemptionSearchRow>();
  for (const p of parts) {
    if (!p.ok) return p;
    for (const r of p.rows) {
      const id = String(r.id ?? "");
      if (id && !merged.has(id)) merged.set(id, { id, created_at: r.created_at ?? null });
    }
  }
  const rows = [...merged.values()].sort(
    (a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  );
  return { ok: true, rows };
}
