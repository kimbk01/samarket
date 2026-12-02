import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import {
  handleAdminPointsAdjustPost,
  handleAdminPointsBalanceGet,
  parseAdminPointAdjustServiceDomain,
} from "@/lib/admin/shared-handlers/admin-points-adjust";

import {
  communityMemberCheckRequired,
  guardCommunityScopeMemberTarget,
} from "@/lib/admin/community-admin/community-scope-member.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 정보 공유 5단계 D7: 정보 공유 화면 지급·회수(`serviceDomain: "community"`)만 `community`(정보 공유 운영) 키도 인정.
 * 처리기가 같은 값(`parseAdminPointAdjustServiceDomain(body.serviceDomain)`)으로 원장 `service_domain = 'community'` 를 남긴다.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const raw = (await req.clone().json().catch(() => null)) as { serviceDomain?: unknown; userId?: unknown } | null;
  const gate = await requireAdminPermissionInScope("point", parseAdminPointAdjustServiceDomain(raw?.serviceDomain));
  if (!gate.ok) return gate.response;
  // D7 재감사 3: `community` 키로만 통과했으면 지급·회수 대상이 정보 공유 회원이어야 한다 (관리자 대상 거부) — 처리기와 같은 값(userId)
  if (communityMemberCheckRequired(gate)) {
    const denied = await guardCommunityScopeMemberTarget(gate.sb, String(raw?.userId ?? "").trim());
    if (denied) return denied;
  }
  return handleAdminPointsAdjustPost(gate, req);
}

/** 잔액 조회 — 정보 공유 화면은 `?serviceDomain=community` 를 붙여 같은 범위 권한으로 읽는다 (조회만) */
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
