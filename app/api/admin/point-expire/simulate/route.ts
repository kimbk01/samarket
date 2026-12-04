import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { manilaDateKey } from "@/lib/admin/metrics/manila-period";
import { simulatePointExpireDb } from "@/lib/points/point-expire-db";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const gate = await requireAdminPermission("point");
  if (!gate.ok) return gate.response;
  const body = (await req.json().catch(() => ({}))) as { asOfDate?: string };
  const asOfDate = body.asOfDate?.trim() || (manilaDateKey(new Date().toISOString()) as string);
  try {
    const result = await simulatePointExpireDb(gate.sb, asOfDate);
    if (!result) return NextResponse.json({ ok: true, result: null });
    return NextResponse.json({
      ok: true,
      result: {
        ...result,
        totalByUser: result.totalByUser,
      },
    });
  } catch (e) {
    return adminErrorResponse("save_failed", 500, e);
  }
}
