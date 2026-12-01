import { NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadPlacements } from "@/lib/admin/ads-console/placements/server/load-placements";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/ads-console/placements — 자리·순서 · 광고 현황 자리 지도 (광고 설계 v4 §6-1 · §6-7).
 * 자리 목록 정의 = `placement-registry.ts`. 조회는 요청마다 정해진 수만(자리마다 따로 읽지 않음).
 */
export async function GET(): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  try {
    const model = await loadPlacements(sb);
    return NextResponse.json({ ok: true, ...model });
  } catch (e) {
    console.error("[ads-console placements GET] failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}
