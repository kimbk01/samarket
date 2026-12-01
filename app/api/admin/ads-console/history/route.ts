import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { parseAdminListPage } from "@/lib/admin/pagination/parse-admin-list-page";
import { isAdsConsoleKindGroup } from "@/lib/admin/ads-console/types";
import { AD_HISTORY_MAX_WINDOW, isAdHistoryDidFilter } from "@/lib/admin/ads-history/admin-action-history";
import { loadAdminActionHistoryPage } from "@/lib/admin/ads-history/load-admin-action-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/ads-console/history — 광고 이력 표 (광고 설계 v4 6-11 · 읽기 전용).
 * 쿼리: group(광고 종류 10개) · did(create·update·approve·reject·pause·end·delete·undelete) · limit(20·50·100) · offset.
 * 응답: { ok, rows, total, limit, offset } — 건수는 DB 가 센다. 조회 = 활성 관리자 전원(옛 광고 이력과 같은 가드).
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const sp = req.nextUrl.searchParams;
  const groupRaw = sp.get("group");
  const didRaw = sp.get("did");
  const page = parseAdminListPage(sp, { defaultLimit: 50, maxLimit: 100 });
  if (page.offset + page.limit > AD_HISTORY_MAX_WINDOW) {
    return NextResponse.json({ ok: false, error: "page_too_deep" }, { status: 400 });
  }
  try {
    const result = await loadAdminActionHistoryPage(sb, {
      group: isAdsConsoleKindGroup(groupRaw) ? groupRaw : null,
      did: isAdHistoryDidFilter(didRaw) ? didRaw : null,
      limit: page.limit,
      offset: page.offset,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    console.error("[ads-console/history] read failed", (e as Error).message?.slice(0, 180));
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}
