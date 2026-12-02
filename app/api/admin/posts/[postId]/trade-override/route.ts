import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { tradeAuditMetaArgs } from "@/lib/admin/trade-admin/trade-admin-rpc";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { communityAdminUuidOrNull } from "@/lib/admin/community-admin/community-admin-period";
import { publishTradeListingVisibility } from "@/lib/trade/listing-visibility/listing-visibility-server";
import { invalidateTradePostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { POSTS_TABLE_READ } from "@/lib/posts/posts-db-tables";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { readExpectedUpdatedAt } from "@/lib/admin/concurrency/admin-expected-updated-at";
import {
  callTradePostSetStage,
  readTradeBuyerIdInput,
  resolveTradeSoldBuyer,
  tradeBuyerIdInvalidResponse,
  tradeSoldBuyerErrorResponse,
} from "@/lib/admin/trade-admin/trade-sold-buyer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 관리자: 게시물 강제 — 물품 판매 취소 / 거래완료(판매 확정 구매자 필수)
 * POST /api/admin/posts/[postId]/trade-override
 * body: { action: "cancel_sale" | "force_complete", buyerId?, reason, expectedUpdatedAt? }
 * - 판매 취소: 글만 판매중으로(노출 중이면 관리자 숨김). 거래 채팅(`product_chats`)의 거래 상태는 바꾸지 않는다(D19).
 * - 강제 완료: 구매자 = `resolveTradeSoldBuyer`(U4). 판매자 본인·탈퇴 회원이면 400 invalid_buyer(D17).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ postId: string }> }
) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;

  // 최종 감사 E5: 글 id 형식이 틀리면 DB 오류(500) 대신 400
  const id = communityAdminUuidOrNull((await params).postId);
  if (!id) return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });

  let body: { action?: string; buyerId?: unknown; reason?: string | null; expectedUpdatedAt?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const action = typeof body.action === "string" ? body.action.trim() : "";
  if (!["cancel_sale", "force_complete"].includes(action)) {
    return NextResponse.json(
      { ok: false, error: "invalid_action", message: await adminServerText("admin_api_posts_override_action") },
      { status: 400 }
    );
  }
  const reason = normalizeCommunityAdminReason(body.reason);
  if (!reason) {
    return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
  }
  /** 화면이 불러온 시점의 수정 시각 (추가 감사 F1) */
  const expectedUpdatedAt = readExpectedUpdatedAt(body.expectedUpdatedAt);
  if (expectedUpdatedAt && !Number.isFinite(Date.parse(expectedUpdatedAt))) {
    return NextResponse.json({ ok: false, error: "invalid_expected_updated_at" }, { status: 400 });
  }

  const sb = admin.sb;
  const now = new Date().toISOString();

  if (action === "cancel_sale") {
    // 판매 취소 = 판매중 + 노출 중이면 관리자 숨김 — 재감사 v2 D-1: DB 함수 1번(글 + 기록 한 트랜잭션, 구매자 칸 정리)
    const res = await callTradePostSetStage(sb, {
      p_post_id: id,
      p_actor_id: admin.userId,
      p_stage: "inquiry",
      p_buyer_id: null,
      p_reason: reason,
      p_action: "cancel_sale",
      p_expected_updated_at: expectedUpdatedAt,
      ...tradeAuditMetaArgs(req),
    });
    if (!res.ok) return res.response;
    // 공개였던 글을 이번에 숨겼을 때만 — 열린 목록·검색에서 빼고 거래방 글 상태 문구도 맞춘다 (최종 결함 F2)
    if (res.data.hidden_now === true) {
      await publishTradeListingVisibility(id, false, "admin_hidden");
    }
    // 예전 거래방 표(chat_rooms)의 글 상태 칸만 맞춘다 — 거래 채팅(product_chats) 거래 상태는 그대로 (D19)
    try {
      await sb
        .from("chat_rooms")
        .update({ trade_status: "inquiry", updated_at: now })
        .eq("room_type", "item_trade")
        .eq("item_id", id);
    } catch {
      /* ignore */
    }
    invalidateTradePostDetailSharedCache([id]);
    return NextResponse.json({ ok: true });
  }

  const requested = readTradeBuyerIdInput(body.buyerId);
  if (requested === "invalid") return tradeBuyerIdInvalidResponse();

  const { data: beforeSold, error: readErr } = await sb
    .from(POSTS_TABLE_READ)
    .select("sold_buyer_id, reserved_buyer_id, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (readErr) return NextResponse.json({ ok: false, error: "server_error" }, { status: 500 });
  if (!beforeSold) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

  const resolved = await resolveTradeSoldBuyer(sb, id, beforeSold, requested);
  if (!resolved.ok) return tradeSoldBuyerErrorResponse(resolved);
  const soldBuyerId = resolved.buyerId;

  // 강제 완료 — 재감사 v2 D-1: DB 함수 1번(글 + 기록 한 트랜잭션). 판매 시각(sold_at)은 DB 트리거가 채운다.
  const res = await callTradePostSetStage(sb, {
    p_post_id: id,
    p_actor_id: admin.userId,
    p_stage: "completed",
    p_buyer_id: soldBuyerId,
    p_reason: reason,
    p_action: "force_complete",
    p_expected_updated_at:
      expectedUpdatedAt ?? (typeof (beforeSold as { updated_at?: unknown }).updated_at === "string" ? (beforeSold as { updated_at: string }).updated_at : null),
    ...tradeAuditMetaArgs(req),
  });
  if (!res.ok) return res.response;
  try {
    await sb
      .from("chat_rooms")
      .update({ trade_status: "completed", updated_at: now })
      .eq("room_type", "item_trade")
      .eq("item_id", id);
  } catch {
    /* ignore */
  }

  // 판매자 완료 절차 없이 관리자가 완료로 정정 — 판매자 완료 기록(product_chats.seller_completed_at)은 만들지 않는다 (설계 v2 §E-4)
  invalidateTradePostDetailSharedCache([id]);
  return NextResponse.json({ ok: true, soldBuyerId });
}
