/**
 * GET /api/admin/store-orders/buyers?tab=&q=&period=&from=&to=&page=&page_size=&as_of= — 주문 고객 목록.
 * DIPICK 어드민 감사 v2 주문-4. Rows + total + tab counts = one read-only RPC (`admin_store_order_buyers_page`).
 * 함수가 운영 DB 에 없으면 503 `rpc_missing` (대체 조회·쓰기 없음).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { parseAdminOrderBuyersQuery } from "@/lib/admin/store-orders/admin-store-order-buyers-contract";
import { loadAdminOrderBuyersPage } from "@/lib/admin/store-orders/load-admin-store-order-buyers";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  // 구매자 정보 조회 = business 키 — 주문 목록(`store-orders/ops`)과 같은 키
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503, headers: NO_STORE });

  const out = await loadAdminOrderBuyersPage(sb, parseAdminOrderBuyersQuery(req.nextUrl.searchParams));
  if (!out.ok) {
    console.error("[admin order buyers]", out.error, out.message);
    return NextResponse.json(
      { ok: false, error: out.error },
      { status: out.error === "rpc_missing" ? 503 : 500, headers: NO_STORE }
    );
  }
  return NextResponse.json({ ok: true, ...out.result }, { headers: NO_STORE });
}
