import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { listAdminOwnerEventPromoRequests } from "@/lib/platform-event-owner-requests/admin-review";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { parsePlatformAdminListPage } from "@/lib/admin/platform-list/admin-platform-list-page";
import { normalizeAdminListSearch } from "@/lib/admin/list-query/admin-list-query";
import { manilaDateRangeToUtc } from "@/lib/admin/metrics/manila-period";
import { serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/platform-event-owner-requests?status=&q=&from=&to=&limit=&offset=
 * R7 서버 페이지 — `limit`(20/50/100, 기본 20)·`offset` → `total`(count exact).
 * 플랫폼 감사 v3 §3-2: `status=pending`(제출·심사 중) · `q` = 매장 이름 검색 · `from`/`to` = 신청일(PHT 날짜).
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const params = new URL(req.url).searchParams;
  const status = params.get("status");
  const page = parsePlatformAdminListPage(params) ?? { limit: 20, offset: 0 };
  const period = manilaDateRangeToUtc(params.get("from"), params.get("to"));
  try {
    const { items, total } = await listAdminOwnerEventPromoRequests(sb, {
      status,
      limit: page.limit,
      offset: page.offset,
      storeQuery: normalizeAdminListSearch(params.get("q")),
      submittedFromIso: period.fromIso,
      submittedToIso: period.toIso,
    });
    return NextResponse.json({ ok: true, items, total, limit: page.limit, offset: page.offset });
  } catch (e) {
    return serviceErrorResponse(e instanceof Error ? e.message : "failed", 500, "failed", "[/api/admin/platform-event-owner-requests GET]");
  }
}
