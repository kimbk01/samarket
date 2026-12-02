import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { loadAdminGiftLedgerRedemptions } from "@/lib/gift-certificate/admin-gift-ledger-loaders";
import { adminGiftIlikePattern, parseAdminGiftListPage } from "@/lib/gift-certificate/admin-gift-list-page";
import { adminGiftFetchAllRows, adminGiftFetchByIds } from "@/lib/gift-certificate/admin-gift-full-scan";
import { isRedemptionRecognizedFromLedger } from "@/lib/gift-certificate/gift-revenue-recognition";
import { GIFT_TABLES } from "@/lib/gift-certificate/gift-certificate-schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 검색어 → 사용 기록 조건. 예전 화면 검색과 같은 대상 (기능 후퇴 없음 · 재감사 2026-12-02):
 * 상품권 번호 · 매장 이름 · 고객 이름(표시 이름·닉네임·이메일 → 그 고객의 주문) · 주문 번호(·주문 id) · 상품명(→ 그 상품의 상품권).
 * 맞는 id 는 상한 없이 1,000행씩 끝까지 모은다. 맞는 것이 없으면 null.
 */
async function searchOrFilter(sb: SupabaseClient, q: string): Promise<string | null> {
  const pat = adminGiftIlikePattern(q);
  type IdRow = { id: string };
  const all = (table: string, col: string) =>
    adminGiftFetchAllRows<IdRow>((from, to) => sb.from(table).select("id").ilike(col, pat).order("id").range(from, to));
  const [inst, stores, orders, products, byName, byNick, byEmail] = await Promise.all([
    all(GIFT_TABLES.instances, "public_gift_number"),
    all("stores", "store_name"),
    all("store_orders", "order_no"),
    all(GIFT_TABLES.products, "title"),
    all("profiles", "display_name"),
    all("profiles", "nickname"),
    all("profiles", "email"),
  ]);
  for (const r of [inst, stores, orders, products, byName, byNick, byEmail]) {
    if (!r.ok) throw new Error(r.error);
  }
  const ids = (r: { ok: true; rows: IdRow[] } | { ok: false; error: string }) =>
    r.ok ? r.rows.map((x) => String(x.id ?? "")).filter(Boolean) : [];
  const userIds = [...new Set([...ids(byName), ...ids(byNick), ...ids(byEmail)])];
  const [productInstances, customerOrders] = await Promise.all([
    adminGiftFetchByIds<IdRow>(ids(products), (batch, from, to) =>
      sb.from(GIFT_TABLES.instances).select("id").in("product_id", batch).order("id").range(from, to)
    ),
    adminGiftFetchByIds<IdRow>(userIds, (batch, from, to) =>
      sb.from("store_orders").select("id").in("user_id", batch).order("id").range(from, to)
    ),
  ]);
  if (!productInstances.ok) throw new Error(productInstances.error);
  if (!customerOrders.ok) throw new Error(customerOrders.error);
  const instanceIds = [...new Set([...ids(inst), ...productInstances.rows.map((r) => String(r.id))])];
  const orderIds = [...new Set([...ids(orders), ...customerOrders.rows.map((r) => String(r.id))])];
  if (UUID_RE.test(q.trim())) orderIds.push(q.trim().toLowerCase());
  const st = ids(stores);
  const parts: string[] = [];
  if (instanceIds.length) parts.push(`instance_id.in.(${instanceIds.join(",")})`);
  if (st.length) parts.push(`store_id.in.(${st.join(",")})`);
  if (orderIds.length) parts.push(`order_id.in.(${orderIds.join(",")})`);
  return parts.length ? parts.join(",") : null;
}

/**
 * GET /api/admin/gift-certificates/redemptions — 사용 내역 (서버 쪽 넘김·검색 · 플랫폼 감사 v3 §3-4, 예전 300건 상한).
 * `page`·`size`·`q`(상품권 번호·매장·고객 이름·주문 번호·상품명)·`filter`(all·pending·recognized·reversed) → `{ redemptions, total }`.
 * 수익 확정 여부는 원장에서 계산하는 값이라, pending·recognized 거름은 해당 사용 기록 id 를 끝까지 읽어 거른 뒤 쪽을 자른다.
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const sb = gate.sb;
  const sp = new URL(req.url).searchParams;
  const page = parseAdminGiftListPage(sp);
  const filter = (sp.get("filter") ?? "all").trim().toLowerCase();
  const empty = () => NextResponse.json({ ok: true, redemptions: [], total: 0, page: page.page, size: page.size });

  let orFilter: string | null = null;
  if (page.q) {
    try {
      orFilter = await searchOrFilter(sb, page.q);
    } catch {
      return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
    }
    if (!orFilter) return empty();
  }

  let pageIds: string[] = [];
  let total = 0;

  if (filter === "pending" || filter === "recognized") {
    const all = await adminGiftFetchAllRows<{ id: string }>((from, to) => {
      let q = sb
        .from(GIFT_TABLES.redemptions)
        .select("id")
        .eq("reversed", false)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
      if (orFilter) q = q.or(orFilter);
      return q;
    });
    if (!all.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
    const ids = all.rows.map((r) => String(r.id));
    const ledger = await adminGiftFetchByIds<{ redemption_id: string; entry_type: string; amount: number }>(
      ids,
      (batch, from, to) =>
        sb
          .from(GIFT_TABLES.revenueLedger)
          .select("redemption_id, entry_type, amount")
          .in("redemption_id", batch)
          .order("redemption_id")
          .order("created_at")
          .range(from, to)
    );
    if (!ledger.ok) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
    const byId = new Map<string, { entry_type: string; amount: number }[]>();
    for (const e of ledger.rows) {
      const list = byId.get(String(e.redemption_id)) ?? [];
      list.push({ entry_type: String(e.entry_type ?? ""), amount: Math.trunc(Number(e.amount) || 0) });
      byId.set(String(e.redemption_id), list);
    }
    const wantRecognized = filter === "recognized";
    const matched = ids.filter((id) => isRedemptionRecognizedFromLedger(byId.get(id) ?? []) === wantRecognized);
    total = matched.length;
    pageIds = matched.slice(page.from, page.to + 1);
  } else {
    let q = sb
      .from(GIFT_TABLES.redemptions)
      .select("id", { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(page.from, page.to);
    if (filter === "reversed") q = q.eq("reversed", true);
    if (orFilter) q = q.or(orFilter);
    const { data, error, count } = await q;
    if (error) return NextResponse.json({ ok: false, error: "db_error" }, { status: 500 });
    pageIds = ((data ?? []) as { id: string }[]).map((r) => String(r.id));
    total = count ?? pageIds.length;
  }

  if (pageIds.length === 0) {
    return NextResponse.json({ ok: true, redemptions: [], total, page: page.page, size: page.size });
  }
  const result = await loadAdminGiftLedgerRedemptions(sb, { redemptionIds: pageIds });
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: 500 });
  }
  return NextResponse.json({ ok: true, redemptions: result.redemptions, total, page: page.page, size: page.size });
}
