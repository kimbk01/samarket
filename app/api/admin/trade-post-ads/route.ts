import { NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/trade-post-ads — 거래 상세 광고 신청 목록 (서비스 롤).
 */
export async function GET(): Promise<NextResponse> {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_service_client_missing") }, { status: 503 });
  }

  const { data, error } = await sb
    .from("trade_post_ads")
    .select(
      [
        "id, post_id, user_id, ad_product_id, apply_status, point_cost, priority, start_at, end_at, admin_memo, created_at, updated_at",
        "post:posts!trade_post_ads_post_id_fkey(id, title, status, category_id, region, city, author_nickname)",
        "product:ad_products!trade_post_ads_ad_product_id_fkey(id, name, placement, duration_days, point_cost, service_type, region_target, category_id)",
      ].join(", ")
    )
    .order("created_at", { ascending: false })
    .limit(300);

  if (error) {
    const relationMissing =
      error.message.includes("Could not find a relationship") ||
      error.message.includes("relationship") ||
      error.message.includes("foreign key");
    if (!relationMissing) {
      return internalErrorResponse("load_failed", "[/api/admin/trade-post-ads GET]", error);
    }
    const fallback = await sb
      .from("trade_post_ads")
      .select("id, post_id, user_id, ad_product_id, apply_status, point_cost, priority, start_at, end_at, admin_memo, created_at, updated_at")
      .order("created_at", { ascending: false })
      .limit(300);
    if (fallback.error) {
      return internalErrorResponse("load_failed", "[/api/admin/trade-post-ads GET]", fallback.error);
    }
    return NextResponse.json({ ok: true, rows: fallback.data ?? [] });
  }

  return NextResponse.json({ ok: true, rows: data ?? [] });
}
