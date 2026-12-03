import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { handleAdminMemberTradeGet } from "@/lib/admin/shared-handlers/admin-member-trade";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 거래 Admin 회원 조회 — 중앙 `/api/admin/users/[id]/*` 와 같은 공용 처리 · 같은 데이터 · 같은 감사. 가드는 거래 Admin(O-2) — 2단계 결정 2 로 G-15(users 키) 대체 */
export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  /** 어드민 감사 2단계 PM7·결정 2 (2026-12-03) — 마켓 회원 거래 내역 = 거래 Admin 가드(O-2) */
  const gate = await requireTradeAdmin();
  if (!gate.ok) return gate.response;
  return handleAdminMemberTradeGet(gate, req, ctx);
}
