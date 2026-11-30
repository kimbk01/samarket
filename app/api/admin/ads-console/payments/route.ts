import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { parseAdminListPage } from "@/lib/admin/pagination/parse-admin-list-page";
import { isAdPaymentType, type AdPaymentCurrencyFilter } from "@/lib/admin/ads-console/c2/payments-model";
import { AD_PAYMENTS_MAX_WINDOW, loadAdPaymentsPage } from "@/lib/admin/ads-console/c2/payments-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/ads-console/payments — 광고 결제·환불 내역 (설계 plan.html v3 §4 · 읽기 전용).
 * 쿼리: currency(all·point·cash) · type(deduct·hold·hold_release·refund·partial_refund·paid_extend) · from·to(YYYY-MM-DD PHT) · limit·offset.
 * 응답: { ok, rows, total, pointTotal, cashTotal, limit, offset } — 건수는 서버가 센다(count exact).
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const sp = req.nextUrl.searchParams;
  const cur = String(sp.get("currency") ?? "all").trim();
  const currency: AdPaymentCurrencyFilter = cur === "point" || cur === "cash" ? cur : "all";
  const typeRaw = String(sp.get("type") ?? "").trim();
  const type = isAdPaymentType(typeRaw) ? typeRaw : null;
  const day = (k: string) => {
    const v = String(sp.get(k) ?? "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  };
  const page = parseAdminListPage(sp, { defaultLimit: 50, maxLimit: 100 });
  if (page.offset + page.limit > AD_PAYMENTS_MAX_WINDOW) {
    return NextResponse.json({ ok: false, error: "page_too_deep" }, { status: 400 });
  }
  try {
    const result = await loadAdPaymentsPage(sb, {
      currency,
      type,
      from: day("from"),
      to: day("to"),
      limit: page.limit,
      offset: page.offset,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    console.error("[ads-console/payments] read failed", (e as Error).message?.slice(0, 180));
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}
