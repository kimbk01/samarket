import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import {
  handleAdminPointsAdjustPost,
  handleAdminPointsBalanceGet,
  parseAdminPointAdjustServiceDomain,
} from "@/lib/admin/shared-handlers/admin-points-adjust";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 정보 공유 5단계 D7: 정보 공유 화면 지급·회수(`serviceDomain: "community"`)만 `community`(정보 공유 운영) 키도 인정.
 * 처리기가 같은 값(`parseAdminPointAdjustServiceDomain(body.serviceDomain)`)으로 원장 `service_domain = 'community'` 를 남긴다.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const raw = (await req.clone().json().catch(() => null)) as { serviceDomain?: unknown } | null;
  const gate = await requireAdminPermissionInScope("point", parseAdminPointAdjustServiceDomain(raw?.serviceDomain));
  if (!gate.ok) return gate.response;
  return handleAdminPointsAdjustPost(gate, req);
}

/** 잔액 조회 — 정보 공유 화면은 `?serviceDomain=community` 를 붙여 같은 범위 권한으로 읽는다 (조회만) */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const scope = parseAdminPointAdjustServiceDomain(req.nextUrl.searchParams.get("serviceDomain"));
  const gate = await requireAdminPermissionInScope("point", scope);
  if (!gate.ok) return gate.response;
  return handleAdminPointsBalanceGet(gate, req);
}
