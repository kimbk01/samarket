import { NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/trade-ad-point-holds — 거래 광고 포인트 hold/차감 감사 목록.
 */
export async function GET(): Promise<NextResponse> {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_service_client_missing") }, { status: 503 });
  }

  const { data, error } = await sb
    .from("trade_ad_point_holds")
    .select("id, user_id, trade_post_ad_id, amount, status, created_at, updated_at")
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) {
    return internalErrorResponse("load_failed", "[/api/admin/trade-ad-point-holds GET]", error);
  }

  return NextResponse.json({ ok: true, rows: data ?? [] });
}
