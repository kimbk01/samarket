import { POSTS_TABLE_READ } from "@/lib/posts/posts-db-tables";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { readExpectedUpdatedAt } from "@/lib/admin/concurrency/admin-expected-updated-at";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 관리자: 게시물 강제 — 물품 판매 취소 / 거래완료(판매 확정 구매자 필수)
 * POST /api/admin/posts/[postId]/trade-override
 * body: { action: "cancel_sale" | "force_complete", buyerId?, reason? }
 */
import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { callTradeAdminRpc, tradeAuditMetaArgs } from "@/lib/admin/trade-admin/trade-admin-rpc";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import { publishTradeListingVisibility } from "@/lib/trade/listing-visibility/listing-visibility-server";
import { invalidateTradePostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ postId: string }> }
) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;

  const { postId } = await params;
  const id = typeof postId === "string" ? postId.trim() : "";
  if (!id) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_post_id_required") }, { status: 400 });
  }

  let body: { action?: string; buyerId?: string; reason?: string | null; expectedUpdatedAt?: unknown };
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const action = typeof body.action === "string" ? body.action.trim() : "";
  if (!["cancel_sale", "force_complete"].includes(action)) {
    return NextResponse.json(
      { ok: false, error: await adminServerText("admin_api_posts_override_action") },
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
  const buyerRequested =
    typeof body.buyerId === "string" && body.buyerId.trim() ? body.buyerId.trim() : null;

  const sb = admin.sb;
  const now = new Date().toISOString();

  if (action === "cancel_sale") {
    // 판매 취소 = 판매중 + 노출 중이면 관리자 숨김 — 재감사 v2 D-1: DB 함수 1번(글 + 기록 한 트랜잭션, 구매자 칸 정리)
    const res = await callTradeAdminRpc(sb, "admin_trade_post_set_stage", {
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

  const { data: beforeSold } = await sb
    .from(POSTS_TABLE_READ)
    .select("status, sold_buyer_id, reserved_buyer_id, title, updated_at")
    .eq("id", id)
    .maybeSingle();

  let soldBuyerId = buyerRequested;
  if (soldBuyerId && !UUID_RE.test(soldBuyerId)) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_posts_buyer_uuid") }, { status: 400 });
  }
  if (!soldBuyerId) {
    const existing =
      typeof beforeSold?.sold_buyer_id === "string" && beforeSold.sold_buyer_id.trim()
        ? beforeSold.sold_buyer_id.trim()
        : typeof beforeSold?.reserved_buyer_id === "string" && beforeSold.reserved_buyer_id.trim()
          ? beforeSold.reserved_buyer_id.trim()
          : "";
    if (existing) soldBuyerId = existing;
  }
  if (!soldBuyerId) {
    const { data: chats } = await sb
      .from("product_chats")
      .select("buyer_id")
      .eq("post_id", id)
      .limit(50);
    const ids = [
      ...new Set(
        (Array.isArray(chats) ? chats : [])
          .map((r: { buyer_id?: string | null }) =>
            typeof r.buyer_id === "string" ? r.buyer_id.trim() : ""
          )
          .filter(Boolean)
      ),
    ];
    if (ids.length === 1) soldBuyerId = ids[0]!;
    else if (ids.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error: await adminServerText("admin_api_posts_no_buyer_specify"),
          code: "need_sold_buyer",
        },
        { status: 400 }
      );
    } else {
      return NextResponse.json(
        {
          ok: false,
          error: await adminServerText("admin_api_posts_multi_buyer", { n: ids.length }),
          code: "need_sold_buyer",
          candidates: ids,
        },
        { status: 400 }
      );
    }
  }

  // 강제 완료 — 재감사 v2 D-1: DB 함수 1번(글 + 기록 한 트랜잭션). 판매 시각은 DB 트리거가 채운다.
  const res = await callTradeAdminRpc(sb, "admin_trade_post_set_stage", {
    p_post_id: id,
    p_actor_id: admin.userId,
    p_stage: "completed",
    p_buyer_id: soldBuyerId,
    p_reason: reason,
    p_action: "force_complete",
    p_expected_updated_at: expectedUpdatedAt ?? (typeof beforeSold?.updated_at === "string" ? beforeSold.updated_at : null),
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

  // 판매자 완료 절차 없이 관리자가 완료로 정정 — 완료 시각(product_chats.seller_completed_at)은 만들지 않는다 (설계 v2 §E-4)
  invalidateTradePostDetailSharedCache([id]);
  return NextResponse.json({ ok: true, soldBuyerId });
}
