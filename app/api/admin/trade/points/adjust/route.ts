import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { handleAdminPointsAdjustPost, handleAdminPointsBalanceGet } from "@/lib/admin/shared-handlers/admin-points-adjust";
import { tradeAdjustIdempotencyKey } from "@/lib/admin/trade-admin/trade-point-ledger-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * FN-01: 포인트 지급·회수는 중앙 `/api/admin/points/adjust` 와 같은 `point` 키 — 같은 공용 처리 · 같은 감사.
 * 재감사 v2 G-3: 마켓에서 한 지급·회수는 멱등 키 앞에 `trade:` 를 붙여 기록한다(원장 related_id = 멱등 키) —
 * 마켓 원장이 이 줄만 「관리자 지급(마켓)」으로 거른다. DB 변경 없음.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const gate = await requireAdminPermission("point");
  if (!gate.ok) return gate.response;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const scoped = new NextRequest(req.url, {
    method: "POST",
    headers: req.headers,
    // 정보 공유 5단계 B: 마켓 경로는 정보 공유 표시(serviceDomain)를 받지 않는다
    body: JSON.stringify({ ...body, serviceDomain: undefined, idempotencyKey: tradeAdjustIdempotencyKey(body.idempotencyKey) }),
  });
  return handleAdminPointsAdjustPost(gate, scoped);
}

/** 거래 Admin (O-2: 활성 관리자 전원) — 원래 라우트와 같은 공용 처리 · 같은 데이터 · 같은 감사 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const gate = await requireTradeAdmin();
  if (!gate.ok) return gate.response;
  return handleAdminPointsBalanceGet(gate, req);
}
