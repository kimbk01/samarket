import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { handleAdminPointChargesListGet } from "@/lib/admin/shared-handlers/admin-point-charges-list";
import { parsePointChargeAdminScope } from "@/lib/points/point-charge-admin-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<NextResponse> {
  // 정보 공유 5단계 D7: 범위판(`?scope=community`)이면 `community` 키도 인정 — 처리기가 같은 `?scope=` 로
  // `service_domain = 'community'` 필터를 건다(범위 없이 `community` 키로는 통과하지 못하므로 필터가 항상 걸린다).
  const gate = await requireAdminPermissionInScope("point", parsePointChargeAdminScope(req.nextUrl.searchParams.get("scope")));
  if (!gate.ok) return gate.response;
  return handleAdminPointChargesListGet(gate, req);
}
