import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadApprovalQueue } from "@/lib/admin/ads-console/server/approval-queue";
import { toApprovalRows } from "@/lib/admin/ads-console/c2/approval-rows";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/ads-console/approvals — 승인 대기 (설계 v3 §4 · §5-1).
 * 광고 현황 「승인 대기」 숫자와 같은 읽기·같은 판정(`isAdsConsoleAwaitingApproval`). 행마다 판정 표 버튼·돈 미리보기·배달 광고 판.
 * 읽기 전용 · 조회 = 활성 관리자 전원(전체 광고 목록과 같은 가드). 조치는 `POST /api/admin/ads-console/action`.
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  const language = req.nextUrl.searchParams.get("lang") === "en" ? "en" : "ko";
  try {
    const q = await loadApprovalQueue(sb, language);
    return NextResponse.json({ ok: true, rows: toApprovalRows(q.rows, q.versions), truncated: q.truncated });
  } catch (e) {
    console.error("[ads-console approvals]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "read_failed" }, { status: 500 });
  }
}
