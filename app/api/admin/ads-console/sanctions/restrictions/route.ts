import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { listRestrictions, restrictAdvertiser } from "@/lib/ads/sanctions/restrictions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/ads-console/sanctions/restrictions?scope=active|all&limit&offset — 광고 제한 목록
 * POST { subjectType, subjectId, duration: 7d|30d|permanent, reasonCode, memo? } — 광고 제한 등록 (감사 ad_restriction.create)
 * 권한 = ads (광고·홍보 쓰기 키 · admin-route-access 와 같은 키)
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  const res = await listRestrictions(gate.sb, {
    scope: sp.get("scope") === "all" ? "all" : "active",
    limit: Number(sp.get("limit") ?? 50) || 50,
    offset: Number(sp.get("offset") ?? 0) || 0,
  });
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 500 });
  return NextResponse.json({ ok: true, rows: res.rows, total: res.total });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  const meta = getAuditRequestMeta(req);
  const res = await restrictAdvertiser(gate.sb, {
    subjectType: body.subjectType,
    subjectId: body.subjectId,
    duration: body.duration,
    reasonCode: body.reasonCode,
    memo: body.memo,
    adminId: gate.actor.userId,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.httpStatus });
  return NextResponse.json({ ok: true, id: res.id });
}
