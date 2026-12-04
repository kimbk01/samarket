import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { updatePointExpirePolicyDb, type PointExpirePolicyPatch } from "@/lib/points/point-expire-db";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const gate = await requireAdminPermission("point");
  if (!gate.ok) return gate.response;

  const { id } = await params;
  let raw: PointExpirePolicyPatch & { reason?: unknown };
  try {
    raw = (await req.json()) as PointExpirePolicyPatch & { reason?: unknown };
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  /** R2 — 소멸 정책 저장(pointPolicySave · L2) 사유 필수 → 감사 `after.reason`. 사유는 정책 행에 쓰지 않는다. */
  const { reason: rawReason, ...body } = raw;
  const reason = parseAdminReason(rawReason);
  if (!reason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }

  try {
    // 감사 before — 변경 전 정책 행 (V3-06)
    const { data: beforeRow } = await gate.sb.from("point_expire_policies").select("*").eq("id", id).maybeSingle();
    const policy = await updatePointExpirePolicyDb(gate.sb, id, body);
    await appendAdminRouteAudit(gate.sb, req, {
      actorId: gate.actor.userId,
      targetType: "point_expire_policy",
      targetId: id,
      action: "point_expire_policy.update",
      before: (beforeRow ?? null) as Record<string, unknown> | null,
      after: {
        patch: body as unknown as Record<string, unknown>,
        policy: policy as unknown as Record<string, unknown>,
        reason,
      },
    });
    return NextResponse.json({ ok: true, policy });
  } catch (e) {
    if (e instanceof Error && e.message === "not_found") return adminErrorResponse("not_found", 404);
    return adminErrorResponse("save_failed", 500, e);
  }
}
