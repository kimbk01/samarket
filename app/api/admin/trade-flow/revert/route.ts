import { POSTS_TABLE_READ } from "@/lib/posts/posts-db-tables";
import { adminServerText } from "@/lib/i18n/admin-server-language";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 관리자: **대상 거래 하나**(product_chats 1행)의 거래 완료·후기 구간을 되돌림 → 대화 중(chatting) + 신뢰 기록 되돌림.
 * 최종 감사 D4: 같은 글의 다른 거래 채팅은 건드리지 않는다. 같은 글에 다른 완료 거래가 있으면 409.
 * 최종 감사 D5: 글 판매 단계는 DB 함수 `admin_trade_post_set_stage(inquiry)` 로만 되돌린다(이 구매자에게 판매완료였던 글만).
 * 후기는 원본 전체를 운영 기록(audit_logs before_json)에 남긴 뒤 **삭제**한다(화면에서 복구 불가) — 재감사 v2 F-5
 * (숨김으로 남기면 고유 인덱스 때문에 다시 거래한 두 사람이 후기를 새로 못 쓴다).
 * 순서: 다른 거래 확인 → 기록 → 후기 삭제 → 신뢰 기록 되돌림 → 거래 상태(현재 상태 조건) → 글 단계. 앞 단계가 실패하면 뒤 단계는 하지 않는다.
 * POST { roomId: string, reason: string }
 */
import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  TRADE_FLOW_ADMIN_REASON_MIN_LENGTH,
  parseTradeFlowAdminReason,
} from "@/lib/admin/trade-flow/trade-flow-admin-action";
import { getServiceOrAnonClient } from "@/lib/admin/verify-admin-user-server";
import { requireSupabaseEnv } from "@/lib/env/runtime";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { invalidateTradePostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import {
  TRADE_DEAL_REVERT_BLOCKING_SIBLING_FLOWS,
  isTradeDealRevertable,
} from "@/lib/admin/trade-flow/trade-deal-links";

export async function POST(req: NextRequest) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  const supabaseEnv = requireSupabaseEnv({ requireAnonKey: true });
  if (!supabaseEnv.ok) {
    return NextResponse.json({ ok: false, error: supabaseEnv.error }, { status: 500 });
  }

  let body: { roomId?: string; reason?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_json_required") }, { status: 400 });
  }
  const roomId = typeof body.roomId === "string" ? body.roomId.trim() : "";
  if (!roomId) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_room_id_required") }, { status: 400 });
  }
  const reason = parseTradeFlowAdminReason(body.reason);
  if (!reason) {
    return NextResponse.json(
      { ok: false, error: "reason_required", reasonMinLength: TRADE_FLOW_ADMIN_REASON_MIN_LENGTH },
      { status: 400 }
    );
  }

  // 재감사 v2 (V-6 과 같은 기준): 관리자 쓰기는 서비스 키만 — 익명 키로 대신 쓰지 않는다.
  if (!supabaseEnv.serviceKey) {
    return NextResponse.json({ ok: false, error: "service_role_required" }, { status: 500 });
  }
  const sb = getServiceOrAnonClient(supabaseEnv.url, supabaseEnv.anonKey, supabaseEnv.serviceKey);
   
  const sbAny = sb as any;

  const { data: pc, error: pcErr } = await sbAny
    .from("product_chats")
    .select("id, post_id, buyer_id, seller_id, trade_flow_status, chat_mode, seller_completed_at, buyer_confirmed_at, buyer_confirm_source, review_deadline_at")
    .eq("id", roomId)
    .maybeSingle();

  if (pcErr || !pc) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_chat_room_not_found") }, { status: 404 });
  }

  const row = pc as {
    id: string;
    post_id: string;
    buyer_id: string;
    seller_id: string;
    trade_flow_status: string | null;
  };
  const flow = String(row.trade_flow_status ?? "chatting");
  /** 되돌리기 전 값 — 뒤 단계 실패 시 복구용 */
  const roomBefore = pc as {
    chat_mode?: string | null;
    seller_completed_at?: string | null;
    buyer_confirmed_at?: string | null;
    buyer_confirm_source?: string | null;
    review_deadline_at?: string | null;
  };
  if (flow === "chatting") {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_trade_flow_already_selling") }, { status: 409 });
  }
  if (!isTradeDealRevertable(flow)) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_trade_flow_cannot_revert") }, { status: 409 });
  }

  const postId = row.post_id;
  const buyerId = row.buyer_id;

  const { data: postRow, error: postReadErr } = await sbAny
    .from(POSTS_TABLE_READ)
    .select("id, status, seller_listing_state, sold_buyer_id")
    .eq("id", postId)
    .maybeSingle();
  if (postReadErr) {
    return NextResponse.json({ ok: false, error: "post_read_failed" }, { status: 500 });
  }
  const pMeta = postRow as { status?: string; seller_listing_state?: string | null; sold_buyer_id?: string | null } | null;
  const postSold = pMeta?.status === "sold" || pMeta?.seller_listing_state === "completed";
  if (
    postSold &&
    pMeta?.sold_buyer_id &&
    buyerId !== pMeta.sold_buyer_id
  ) {
    return NextResponse.json(
      {
        ok: false,
        error: await adminServerText("admin_api_trade_flow_revert_only_sold_buyer"),
      },
      { status: 409 }
    );
  }

  // D4 (최종 감사): 같은 글의 다른 거래가 완료 상태면 되돌리지 않는다 — 대상 거래만 되돌리면 글 판매 상태와 어긋난다.
  const { data: siblings, error: sibErr } = await sbAny
    .from("product_chats")
    .select("id, trade_flow_status")
    .eq("post_id", postId)
    .neq("id", roomId)
    .in("trade_flow_status", [...TRADE_DEAL_REVERT_BLOCKING_SIBLING_FLOWS])
    .limit(1);
  if (sibErr) {
    return NextResponse.json({ ok: false, error: "sibling_check_failed" }, { status: 500 });
  }
  if (Array.isArray(siblings) && siblings.length > 0) {
    return NextResponse.json(
      { ok: false, error: await adminServerText("admin_trade_v2_g_api_revert_other_deal_completed") },
      { status: 409 }
    );
  }

  // F-5 (재감사 v2): 후기 원본을 운영 기록(audit_logs before_json)에 통째로 남긴 뒤에만 지운다.
  // 숨김으로 남기면 운영 DB 고유 인덱스(room_id, reviewer_id)·(product_id, reviewer_id, reviewee_id) 때문에
  // 다시 거래를 마친 두 사람이 후기를 새로 쓸 수 없다(already_rated 409) — 숨김 보존은 DB 변경(별도 승인) 뒤.
  // 기록 쓰기가 실패하면 아무것도 바꾸지 않고 실패로 끝낸다.
  const { data: roomReviews, error: revReadErr } = await sbAny
    .from("transaction_reviews")
    .select("*")
    .eq("room_id", roomId);
  if (revReadErr) {
    return NextResponse.json({ ok: false, error: "review_read_failed" }, { status: 500 });
  }
  const reviewRows = (roomReviews ?? []) as Array<Record<string, unknown> & { id: string }>;
  const removedReviewIds = reviewRows.map((r) => r.id);

  // D4 + 재감사: 거래 상태를 먼저 조건부로 되돌린다 — 그사이 바뀌었으면(0행) 후기·신뢰 기록을 건드리지 않고 409
  const now = new Date().toISOString();
  const { data: pcUpdRows, error: pcUpdErr } = await sbAny
    .from("product_chats")
    .update({
      trade_flow_status: "chatting",
      chat_mode: "open",
      seller_completed_at: null,
      buyer_confirmed_at: null,
      buyer_confirm_source: null,
      review_deadline_at: null,
      updated_at: now,
    })
    .eq("id", roomId)
    .eq("trade_flow_status", flow)
    .select("id");
  if (pcUpdErr) {
    return NextResponse.json({ ok: false, error: "trade_update_failed" }, { status: 500 });
  }
  if (!Array.isArray(pcUpdRows) || pcUpdRows.length === 0) {
    return NextResponse.json({ ok: false, error: "conflict" }, { status: 409 });
  }

  /** 뒤 단계(후기 기록·삭제)가 실패하면 거래 상태를 원래대로 돌려 놓는다 — 반쯤 되돌린 채 남기지 않는다 */
  const restoreDeal = async () => {
    try {
      await sbAny
        .from("product_chats")
        .update({
          trade_flow_status: flow,
          chat_mode: roomBefore.chat_mode ?? null,
          seller_completed_at: roomBefore.seller_completed_at ?? null,
          buyer_confirmed_at: roomBefore.buyer_confirmed_at ?? null,
          buyer_confirm_source: roomBefore.buyer_confirm_source ?? null,
          review_deadline_at: roomBefore.review_deadline_at ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", roomId)
        .eq("trade_flow_status", "chatting");
    } catch {
      /* 복구 실패 — 응답의 오류로 관리자에게 알린다 */
    }
  };

  if (reviewRows.length) {
    const meta = getAuditRequestMeta(req);
    const { error: snapErr } = await sbAny.from("audit_logs").insert(
      reviewRows.map((r) => ({
        actor_type: "admin",
        actor_id: admin.actor.userId ?? null,
        target_type: "transaction_review",
        target_id: r.id,
        action: "transaction_review.delete_by_trade_revert",
        before_json: r,
        after_json: { deleted: true, reason, room_id: roomId },
        ip: meta.ip,
        user_agent: meta.userAgent,
      }))
    );
    if (snapErr) {
      await restoreDeal();
      return NextResponse.json({ ok: false, error: "review_snapshot_failed" }, { status: 500 });
    }
  }

  if (removedReviewIds.length) {
    const { error: delErr } = await sbAny.from("transaction_reviews").delete().in("id", removedReviewIds);
    if (delErr) {
      await restoreDeal();
      return NextResponse.json({ ok: false, error: "review_delete_failed" }, { status: 500 });
    }
  }

  // Manner Battery SSOT: reverse canonical trust_events for this room (no DELETE / no manner_temperature mutate).
  try {
    const { reverseTrustEvent, recomputeMemberTrustSnapshot } = await import(
      "@/lib/trust/trust-event-ledger"
    );
    const { data: teRows } = await sbAny
      .from("trust_events")
      .select("id, member_id")
      .eq("source_id", roomId)
      .eq("status", "confirmed");
    const memberIds = new Set<string>();
    for (const row of teRows ?? []) {
      const r = row as { id: string; member_id: string };
      await reverseTrustEvent(sbAny, r.id, "admin_trade_flow_revert");
      if (r.member_id) memberIds.add(r.member_id);
    }
    // Also reverse review-sourced events linked via transaction_reviews for this room
    // 후기는 위에서 지웠다 — 지우기 전에 읽은 원본 id 로 후기에서 나온 신뢰 기록을 되돌린다
    for (const rev of reviewRows) {
      const reviewId = (rev as { id: string }).id;
      const { data: reviewEvents } = await sbAny
        .from("trust_events")
        .select("id, member_id")
        .eq("source_type", "transaction_review")
        .eq("source_id", reviewId)
        .eq("status", "confirmed");
      for (const ev of reviewEvents ?? []) {
        const e = ev as { id: string; member_id: string };
        await reverseTrustEvent(sbAny, e.id, "admin_trade_flow_revert_review");
        if (e.member_id) memberIds.add(e.member_id);
      }
    }
    for (const mid of memberIds) {
      await recomputeMemberTrustSnapshot(sbAny, mid);
    }
  } catch {
    /* trust_events unavailable — do not fall back to manner_temperature mutation */
  }

  // D5: 이 구매자에게 판매완료였던 글만 — 판매 단계 단일 경로(DB 함수: status·판매 시각·구매자 칸·운영 기록을 함께)
  let postReverted = false;
  if (postSold && pMeta?.sold_buyer_id === buyerId) {
    const meta = getAuditRequestMeta(req);
    const { data: stageRes, error: stageErr } = await sbAny.rpc("admin_trade_post_set_stage", {
      p_post_id: postId,
      p_actor_id: admin.actor.userId ?? null,
      p_stage: "inquiry",
      p_buyer_id: null,
      p_reason: reason,
      p_action: null,
      p_expected_updated_at: null,
      p_ip: meta.ip,
      p_user_agent: meta.userAgent,
    });
    const stage = (stageRes ?? null) as { ok?: boolean; error?: string } | null;
    if (stageErr || !stage?.ok) {
      return NextResponse.json({ ok: false, error: "post_update_failed" }, { status: 500 });
    }
    postReverted = true;
  }

  // 예전 거래 채팅방(chat_rooms item_trade) — 이 구매자 방만
  try {
    await sbAny
      .from("chat_rooms")
      .update({ trade_status: "inquiry", updated_at: now })
      .eq("room_type", "item_trade")
      .eq("item_id", postId)
      .eq("buyer_id", buyerId);
  } catch {
    /* 테이블 없으면 무시 */
  }

  await appendAdminRouteAudit(sbAny, req, {
    actorId: admin.actor.userId,
    targetType: "product_chat",
    targetId: roomId,
    action: "trade_flow.revert",
    before: { trade_flow_status: flow, post_status: pMeta?.status ?? null, sold_buyer_id: pMeta?.sold_buyer_id ?? null },
    after: {
      trade_flow_status: "chatting",
      reason,
      post_id: postId,
      buyer_id: buyerId,
      removed_review_ids: removedReviewIds,
      post_reverted: postReverted,
    },
  });
  invalidateTradePostDetailSharedCache([postId]);
  return NextResponse.json({ ok: true, postId, roomId });
}
