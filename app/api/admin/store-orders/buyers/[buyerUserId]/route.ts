/**
 * GET /api/admin/store-orders/buyers/{buyerUserId} — 고객별 주문 화면 제목용 고객 이름 (읽기 전용, 회원 표만).
 * DIPICK 어드민 감사 v2 주문-4: 「○○ 님 주문」.
 */
import { NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { loadAdminOrderBuyerLabel } from "@/lib/admin/store-orders/load-admin-store-order-buyers";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(_req: Request, ctx: { params: Promise<{ buyerUserId: string }> }) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503, headers: NO_STORE });

  const { buyerUserId } = await ctx.params;
  const out = await loadAdminOrderBuyerLabel(sb, String(buyerUserId ?? ""));
  if (!out.ok) return NextResponse.json({ ok: false, error: out.error }, { status: 400, headers: NO_STORE });
  return NextResponse.json({ ok: true, label: out.label }, { headers: NO_STORE });
}
