import { NextRequest, NextResponse } from "next/server";
import { requireAdminMoneyAction } from "@/lib/admin/access/admin-money-actions";
import { updatePointReclaimPolicyDb, type PointReclaimPolicyPatch } from "@/lib/points/point-execution-db";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 포인트 회수 정책 변경 — 재감사 v2 §1-7·4-2 (결정 1): 화면(최고관리자)·API(point) 불일치를 돈 처리 단일 가드로 맞춘다.
 * 권한 = 재무 키 · 사유 2자 필수 · 감사 before/after. 화면 토글도 같은 판정(`ADMIN_MONEY_ACTION_ROUTE`).
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const gate = await requireAdminMoneyAction("pointReclaimPolicy", req);
  if (!gate.ok) return gate.response;

  const { id } = await params;
  let body: PointReclaimPolicyPatch & { reason?: unknown };
  try {
    body = (await req.json()) as PointReclaimPolicyPatch & { reason?: unknown };
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const { reason: _reason, ...patch } = body;
  void _reason;

  try {
    // 감사 before — 변경 전 정책 행 (V3-06)
    const { data: beforeRow } = await gate.sb.from("point_reclaim_policies").select("*").eq("id", id).maybeSingle();
    const policy = await updatePointReclaimPolicyDb(gate.sb, id, patch);
    await gate.audit({
      targetType: "point_reclaim_policy",
      targetId: id,
      before: (beforeRow ?? null) as Record<string, unknown> | null,
      after: { patch: patch as unknown as Record<string, unknown>, policy: policy as unknown as Record<string, unknown> },
    });
    return NextResponse.json({ ok: true, policy });
  } catch (e) {
    if (e instanceof Error && e.message === "not_found") return adminErrorResponse("not_found", 404);
    return adminErrorResponse("save_failed", 500, e);
  }
}
