import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { handleAdminPointsBalanceGet, handleAdminUserPointsAdjust } from "@/lib/admin/points/admin-user-points-adjust";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 마켓 지급·회수 — 중앙과 같은 처리기 하나(재감사 v2 §7) · 같은 돈 가드(재무 키 + 사유 2자 + 감사, §4-1 결정 1).
 * 재감사 v2 G-3: 마켓에서 한 지급·회수는 멱등 키 앞에 `trade:` 를 붙여 기록한다(처리기 source="trade").
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return handleAdminUserPointsAdjust(req, { source: "trade" });
}

/** 거래 Admin (O-2: 활성 관리자 전원) — 원장 잔액 읽기만 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const gate = await requireTradeAdmin();
  if (!gate.ok) return gate.response;
  return handleAdminPointsBalanceGet(gate, req);
}
