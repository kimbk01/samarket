import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { handleAdminMemberModerationGet, handleAdminMemberModerationPost } from "@/lib/admin/shared-handlers/admin-member-moderation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 거래 Admin 회원 조회 — 중앙 `/api/admin/users/[id]/*` 와 같은 공용 처리 · 같은 데이터 · 같은 감사. 조회 가드는 거래 Admin(O-2) */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  /** 어드민 감사 2단계 PM7·결정 2 (2026-12-03) — 마켓 회원 제재 상태 조회 = 거래 Admin 가드(O-2). 정지·해제(POST)는 users 그대로 */
  const gate = await requireTradeAdmin();
  if (!gate.ok) return gate.response;
  return handleAdminMemberModerationGet(gate, req, ctx);
}

/** MB-01: 회원 계정 정지·해제는 중앙 `/api/admin/users/[id]/moderation` 과 같은 `users` 키 — 같은 공용 처리 · 같은 감사 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const gate = await requireAdminPermission("users");
  if (!gate.ok) return gate.response;
  return handleAdminMemberModerationPost(gate, req, ctx);
}
