import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { liftRestriction } from "@/lib/ads/sanctions/restrictions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/admin/ads-console/sanctions/restrictions/[id]/lift — 광고 제한 해제 (감사 ad_restriction.lift) */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const { id } = await ctx.params;
  const meta = getAuditRequestMeta(req);
  const res = await liftRestriction(gate.sb, {
    id,
    adminId: gate.actor.userId,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.httpStatus });
  return NextResponse.json({ ok: true, id: res.id });
}
