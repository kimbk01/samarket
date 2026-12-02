import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { communityAdminUuidOrNull } from "@/lib/admin/community-admin/community-admin-period";
import { loadTradePostBuyerCandidates } from "@/lib/admin/trade-admin/trade-sold-buyer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/posts/[postId]/buyers — 구매자 후보 (거래완료·예약중 정정 · 강제 완료 선택 칸).
 * 후보 규칙 = `loadTradePostBuyerCandidates` (판매 단계 정정·강제 완료와 같은 함수 — 최종 감사 U4).
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ postId: string }> }
) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;

  const postId = communityAdminUuidOrNull((await params).postId);
  if (!postId) return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });

  const r = await loadTradePostBuyerCandidates(admin.sb, postId);
  if (!r.ok) return NextResponse.json({ ok: false, error: "server_error" }, { status: 500 });
  return NextResponse.json({ ok: true, buyers: r.buyers, uniqueBuyerIds: r.uniqueBuyerIds });
}
