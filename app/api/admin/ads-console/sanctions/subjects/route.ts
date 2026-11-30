import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { lookupRestrictionSubjects } from "@/lib/ads/sanctions/restrictions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/ads-console/sanctions/subjects?type=member|store&q= — 제한 등록 창의 대상 조회 (2자 이상 · 최대 20) */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  const type = sp.get("type") === "store" ? "store" : "member";
  const res = await lookupRestrictionSubjects(gate.sb, { type, q: String(sp.get("q") ?? "") });
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 500 });
  return NextResponse.json({ ok: true, items: res.items });
}
