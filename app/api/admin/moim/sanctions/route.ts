/**
 * GET /api/admin/moim/sanctions — 모임 제재 이력 (설계 moim §8 「제재 이력」). 권한 키 `moim`.
 * query: filter=active|expiring(7일 안 만료)|expired|revoked|all · kind=all|moim|content|user(R5 D2) · userId(그 회원만) · moimId · limit · offset
 *  · period=today|7d|30d|custom|all (+from,to = YYYY-MM-DD PHT) — 제재 시각 기준 (정보 공유 단독 운영 2단계 E11)
 */
import { NextResponse, type NextRequest } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { MOIM_ADMIN_SANCTION_FILTERS, MOIM_ADMIN_SANCTION_KINDS, pickEnum } from "@/lib/admin/moim/moim-admin-contract";
import { listAdminMoimSanctions, parseMoimAdminPage } from "@/lib/admin/moim/moim-admin-queries.server";
import { moimAdminReadError, moimAdminUuid } from "@/lib/admin/moim/moim-admin-route.server";
import { parseCommunityAdminPeriodFromSearch } from "@/lib/admin/community-admin/community-admin-period";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const gate = await requireAdminPermissionInScope("moim", "community");
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  const period = parseCommunityAdminPeriodFromSearch(sp, { defaultPeriod: "all" });
  if (!period.ok) return NextResponse.json({ ok: false, error: period.error }, { status: 400 });
  const res = await listAdminMoimSanctions(gate.sb, {
    createdFromIso: period.fromIso,
    createdToIso: period.toIso,
    filter: pickEnum(MOIM_ADMIN_SANCTION_FILTERS, sp.get("filter"), "active"),
    kind: pickEnum(MOIM_ADMIN_SANCTION_KINDS, sp.get("kind"), "all"),
    moimId: moimAdminUuid(sp.get("moimId")),
    userId: moimAdminUuid(sp.get("userId")),
    ...parseMoimAdminPage(sp),
  });
  if (!res.ok) return moimAdminReadError(res.error);
  return NextResponse.json(res);
}
