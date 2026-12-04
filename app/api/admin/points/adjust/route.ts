import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import {
  handleAdminPointsBalanceGet,
  handleAdminUserPointsAdjust,
  parseAdminPointAdjustServiceDomain,
} from "@/lib/admin/points/admin-user-points-adjust";
import {
  communityMemberCheckRequired,
  guardCommunityScopeMemberTarget,
} from "@/lib/admin/community-admin/community-scope-member.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 회원 포인트 지급·회수 — 재감사 v2 §4-1 결정 1: 돈 처리 = 재무 키 하나 + 사유 2자 + 감사 (`requireAdminMoneyAction`).
 * 정보 공유 화면이 보내는 `serviceDomain: "community"` 는 원장 표시만 남기고 권한을 넓히지 않는다 (예전 D7 의 community 키 인정 폐지).
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleAdminUserPointsAdjust(req, { source: "central" });
}

/** 잔액 조회(읽기만) — 정보 공유 화면은 `?serviceDomain=community` 를 붙여 같은 범위 권한으로 읽는다 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const scope = parseAdminPointAdjustServiceDomain(req.nextUrl.searchParams.get("serviceDomain"));
  const gate = await requireAdminPermissionInScope("point", scope);
  if (!gate.ok) return gate.response;
  if (communityMemberCheckRequired(gate)) {
    const denied = await guardCommunityScopeMemberTarget(gate.sb, new URL(req.url).searchParams.get("userId")?.trim() ?? "");
    if (denied) return denied;
  }
  return handleAdminPointsBalanceGet(gate, req);
}
