/**
 * GET /api/admin/moim/host-requests — 미접속 모임장 변경 요청 큐 (설계 moim §6 P8 · §8). 권한 키 `moim`.
 * query: status=requested(기본)|done|declined|cancelled|all · limit · offset
 *  · period=today|7d|30d|custom|all (+from,to = YYYY-MM-DD PHT) — 요청 시각 기준 (정보 공유 단독 운영 2단계 E11)
 */
import { NextResponse, type NextRequest } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { MOIM_ADMIN_HOST_REQUEST_STATUSES, pickEnum } from "@/lib/admin/moim/moim-admin-contract";
import { listAdminMoimHostRequests, parseMoimAdminPage } from "@/lib/admin/moim/moim-admin-queries.server";
import { moimAdminReadError } from "@/lib/admin/moim/moim-admin-route.server";
import { parseCommunityAdminPeriodFromSearch } from "@/lib/admin/community-admin/community-admin-period";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const gate = await requireAdminPermissionInScope("moim", "community");
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  const period = parseCommunityAdminPeriodFromSearch(sp, { defaultPeriod: "all" });
  if (!period.ok) return NextResponse.json({ ok: false, error: period.error }, { status: 400 });
  const res = await listAdminMoimHostRequests(gate.sb, {
    status: pickEnum(MOIM_ADMIN_HOST_REQUEST_STATUSES, sp.get("status"), "requested"),
    createdFromIso: period.fromIso,
    createdToIso: period.toIso,
    ...parseMoimAdminPage(sp),
  });
  if (!res.ok) return moimAdminReadError(res.error);
  return NextResponse.json(res);
}
