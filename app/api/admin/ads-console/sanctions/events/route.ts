import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { listSanctionEvents } from "@/lib/ads/sanctions/sanction-reads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/ads-console/sanctions/events?limit&offset — 제재 종료 기록 (ad_sanction_events) */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  const res = await listSanctionEvents(gate.sb, {
    limit: Number(sp.get("limit") ?? 50) || 50,
    offset: Number(sp.get("offset") ?? 0) || 0,
  });
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 500 });
  return NextResponse.json({ ok: true, rows: res.rows, total: res.total });
}
