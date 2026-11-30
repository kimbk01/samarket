import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { listReportedFeedAds } from "@/lib/ads/sanctions/sanction-reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/ads-console/sanctions/reported?scope=open|all — 신고된 피드 배너 (reports target_type feed_ad → 캠페인) */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const scope = req.nextUrl.searchParams.get("scope") === "all" ? "all" : "open";
  const res = await listReportedFeedAds(gate.sb, { scope });
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 500 });
  return NextResponse.json({ ok: true, rows: res.rows });
}
