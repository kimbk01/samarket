import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadAdPaymentsMonthSummary } from "@/lib/admin/ads-console/c2/payments-month-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/ads-console/payments/summary?month=YYYY-MM — 결제·환불 내역 위 「이번 달 합계」 (광고 설계 v4 6-9 · 읽기 전용).
 * month 를 빼면 지금 달(PHT). 응답: { ok, month, point, cash, truncated } — 포인트 = 개수 · Cash = minor.
 */
export async function GET(req: NextRequest) {
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  try {
    const summary = await loadAdPaymentsMonthSummary(sb, req.nextUrl.searchParams.get("month"));
    return NextResponse.json({ ok: true, ...summary });
  } catch (e) {
    console.error("[ads-console/payments/summary] read failed", (e as Error).message?.slice(0, 180));
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}
