/**
 * GET /api/admin/store-orders/resolve?order_no=&store_id= — 주문번호(또는 주문 ID) → 주문 (정확히 일치, 읽기 전용).
 * 주문별 금액 추적 찾기 (DIPICK 어드민 감사 v2 주문-2). 같은 번호가 여러 매장이면 모두 돌려준다(상한 20).
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { resolveAdminStoreOrderNo } from "@/lib/admin/store-orders/resolve-admin-store-order-no";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(req: NextRequest) {
  // 주문별 금액 추적(`/api/admin/finance/order-money-chain`)과 같은 business 키
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503, headers: NO_STORE });

  const sp = req.nextUrl.searchParams;
  const out = await resolveAdminStoreOrderNo(sb, { orderNo: sp.get("order_no") ?? "", storeId: sp.get("store_id") });
  if (!out.ok) {
    if (out.error === "query_failed") console.error("[admin order resolve]", out.message);
    return NextResponse.json({ ok: false, error: out.error }, { status: out.error === "invalid_input" ? 400 : 500, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, matches: out.matches }, { headers: NO_STORE });
}
