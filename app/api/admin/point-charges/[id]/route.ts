import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { handleAdminPointChargeGet, handleAdminPointChargePatch } from "@/lib/admin/shared-handlers/admin-point-charge-item";
import { parsePointChargeAdminScope } from "@/lib/points/point-charge-admin-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 정보 공유 5단계 D7: 범위판(`scope=community`)이면 `community`(정보 공유 운영) 키도 인정.
 * 범위 값은 처리기의 범위 검사(`denyOutOfScopeCharge` — 범위 밖 403 out_of_scope)와 **같은 식**으로 읽는다.
 */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const gate = await requireAdminPermissionInScope("point", parsePointChargeAdminScope(req.nextUrl.searchParams.get("scope")));
  if (!gate.ok) return gate.response;
  return handleAdminPointChargeGet(gate, req, ctx);
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const body = (await req.clone().json().catch(() => null)) as { scope?: unknown } | null;
  const scope = parsePointChargeAdminScope(req.nextUrl.searchParams.get("scope") ?? body?.scope);
  const gate = await requireAdminPermissionInScope("point", scope);
  if (!gate.ok) return gate.response;
  return handleAdminPointChargePatch(gate, req, ctx);
}
