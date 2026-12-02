import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { tradeAuditMetaArgs } from "@/lib/admin/trade-admin/trade-admin-rpc";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { communityAdminUuidOrNull } from "@/lib/admin/community-admin/community-admin-period";
import { readExpectedUpdatedAt } from "@/lib/admin/concurrency/admin-expected-updated-at";
import { invalidateTradePostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import {
  callTradePostSetStage,
  readTradeBuyerIdInput,
  resolveTradeSoldBuyer,
  tradeBuyerIdInvalidResponse,
  tradeSoldBuyerErrorResponse,
} from "@/lib/admin/trade-admin/trade-sold-buyer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 판매 단계만 — 숨김·삭제·숨김 해제는 `/api/admin/trade/posts/[id]/moderation` 하나 (최종 감사 D2·U6) */
const STAGE_BY_STATUS: Record<string, "inquiry" | "reserved" | "completed"> = {
  active: "inquiry",
  reserved: "reserved",
  sold: "completed",
};

/**
 * POST /api/admin/posts/[postId]/status — 판매 단계 정정 (노출 상태는 바꾸지 않는다).
 * body: { status: active|reserved|sold, reason, soldBuyerId?|buyerId?, expectedUpdatedAt? }
 * - DB 함수 `admin_trade_post_set_stage` 1번(글 + 기록 한 트랜잭션). 숨긴 글을 판매중으로 정정해도 숨김 그대로(D2).
 * - sold: 구매자 필수(`resolveTradeSoldBuyer`). reserved: 고른 예약 구매자를 함께(M4, 비우면 지금 예약 구매자 유지).
 * - 구매자가 판매자 본인·탈퇴 회원이면 400 invalid_buyer (D17).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ postId: string }> }
) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  const sb = admin.sb;

  const postId = communityAdminUuidOrNull((await params).postId);
  if (!postId) return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });

  let body: { status?: string; reason?: string | null; soldBuyerId?: unknown; buyerId?: unknown; expectedUpdatedAt?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const status = typeof body.status === "string" ? body.status.trim() : "";
  const stage = STAGE_BY_STATUS[status];
  if (!stage) return NextResponse.json({ ok: false, error: "invalid_status" }, { status: 400 });
  const reason = normalizeCommunityAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  /** 화면이 불러온 시점의 수정 시각 (추가 감사 F1 — 화면이 오래된 채 정정하면 409) */
  const expectedUpdatedAt = readExpectedUpdatedAt(body.expectedUpdatedAt);
  if (expectedUpdatedAt && !Number.isFinite(Date.parse(expectedUpdatedAt))) {
    return NextResponse.json({ ok: false, error: "invalid_expected_updated_at" }, { status: 400 });
  }
  const requested = readTradeBuyerIdInput(body.soldBuyerId ?? body.buyerId);
  if (requested === "invalid") return tradeBuyerIdInvalidResponse();

  const { data: beforeRow, error: readErr } = await sb
    .from("posts")
    .select("id, sold_buyer_id, reserved_buyer_id, updated_at")
    .eq("id", postId)
    .maybeSingle();
  if (readErr) return NextResponse.json({ ok: false, error: "server_error" }, { status: 500 });
  if (!beforeRow) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const before = beforeRow as { sold_buyer_id?: unknown; reserved_buyer_id?: unknown; updated_at?: unknown };

  let buyerId: string | null = null;
  if (stage === "completed") {
    const resolved = await resolveTradeSoldBuyer(sb, postId, before, requested);
    if (!resolved.ok) return tradeSoldBuyerErrorResponse(resolved);
    buyerId = resolved.buyerId;
  } else if (stage === "reserved") {
    buyerId = requested;
  }

  const res = await callTradePostSetStage(sb, {
    p_post_id: postId,
    p_actor_id: admin.userId,
    p_stage: stage,
    p_buyer_id: buyerId,
    p_reason: reason,
    p_action: null,
    // 화면을 연 때(없으면 이 요청이 읽은 때)의 수정 시각과 다르면 409 — 추가 감사 F1
    p_expected_updated_at: expectedUpdatedAt ?? (typeof before.updated_at === "string" ? before.updated_at : null),
    ...tradeAuditMetaArgs(req),
  });
  if (!res.ok) return res.response;

  invalidateTradePostDetailSharedCache([postId]);
  return NextResponse.json({
    ok: true,
    soldBuyerId: stage === "completed" ? buyerId : null,
    reservedBuyerId: res.data.reserved_buyer_id ?? null,
    status: res.data.status ?? null,
  });
}
