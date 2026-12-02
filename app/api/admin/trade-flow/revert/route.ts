import { POSTS_TABLE_READ, POSTS_TABLE_WRITE } from "@/lib/posts/posts-db-tables";
import { adminServerText } from "@/lib/i18n/admin-server-language";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 관리자: 해당 채팅방 거래 완료·후기 구간을 되돌림 → 판매중(chatting) + 동일 글 다른 방 복구 + 신뢰 기록 되돌림.
 * 후기는 원본 전체를 운영 기록(audit_logs before_json)에 남긴 뒤에만 지운다 — 재감사 v2 F-5
 * (숨김으로 남기면 고유 인덱스 때문에 다시 거래한 두 사람이 후기를 새로 못 쓴다).
 * 순서: 기록 → 후기 삭제 → 신뢰 기록 되돌림 → 글·거래 상태. 앞 단계가 실패하면 뒤 단계는 하지 않는다.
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

const REVERTABLE = new Set([
  "seller_marked_done",
  "buyer_confirmed",
  "review_pending",
  "review_completed",
  "archived",
  "dispute",
]);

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
    .select("id, post_id, buyer_id, seller_id, trade_flow_status")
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
  if (flow === "chatting") {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_trade_flow_already_selling") }, { status: 409 });
  }
  if (!REVERTABLE.has(flow)) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_trade_flow_cannot_revert") }, { status: 409 });
  }

  const postId = row.post_id;
  const buyerId = row.buyer_id;

  const { data: postRow } = await sbAny
    .from(POSTS_TABLE_READ)
    .select("id, status, sold_buyer_id")
    .eq("id", postId)
    .maybeSingle();
  const pMeta = postRow as { status?: string; sold_buyer_id?: string | null } | null;
  if (
    pMeta?.status === "sold" &&
    pMeta.sold_buyer_id &&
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

  // F-5 (재감사 v2): 후기 원본을 운영 기록(audit_logs before_json)에 통째로 남긴 뒤에만 지운다.
  // 숨김으로 남기면 운영 DB 고유 인덱스(room_id, reviewer_id)·(product_id, reviewer_id, reviewee_id) 때문에
  // 다시 거래를 마친 두 사람이 후기를 새로 쓸 수 없다(already_rated 409) — 숨김 보존은 DB 변경(별도 승인) 뒤.
  // 기록 쓰기가 실패하면 아무것도 바꾸지 않고 실패로 끝낸다.
  const { data: roomReviews, error: revReadErr } = await sbAny
    .from("transaction_reviews")
    .select("*")
    .eq("room_id", roomId);
  if (revReadErr) {
    return NextResponse.json({ ok: false, error: String(revReadErr.message ?? "review_read_failed") }, { status: 500 });
  }
  const reviewRows = (roomReviews ?? []) as Array<Record<string, unknown> & { id: string }>;
  const removedReviewIds = reviewRows.map((r) => r.id);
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
      return NextResponse.json({ ok: false, error: String(snapErr.message ?? "review_snapshot_failed") }, { status: 500 });
    }
  }

  if (removedReviewIds.length) {
    const { error: delErr } = await sbAny.from("transaction_reviews").delete().in("id", removedReviewIds);
    if (delErr) {
      return NextResponse.json({ ok: false, error: String(delErr.message ?? "review_delete_failed") }, { status: 500 });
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

  if (pMeta?.status === "sold" && pMeta.sold_buyer_id === buyerId) {
    const now = new Date().toISOString();
    const { error: postUpdErr } = await sbAny
      .from(POSTS_TABLE_WRITE)
      .update({
        status: "active",
        sold_buyer_id: null,
        seller_listing_state: "inquiry",
        updated_at: now,
      })
      .eq("id", postId);
    if (postUpdErr) {
      return NextResponse.json({ ok: false, error: String(postUpdErr.message ?? "post_update_failed") }, { status: 500 });
    }
  }

  const now = new Date().toISOString();
  const { error: pcUpdErr } = await sbAny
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
    .eq("post_id", postId);
  if (pcUpdErr) {
    return NextResponse.json({ ok: false, error: String(pcUpdErr.message ?? "trade_update_failed") }, { status: 500 });
  }

  try {
    await sbAny
      .from("chat_rooms")
      .update({ trade_status: "inquiry", updated_at: now })
      .eq("room_type", "item_trade")
      .eq("item_id", postId);
  } catch {
    /* 테이블 없으면 무시 */
  }

  await appendAdminRouteAudit(sbAny, req, {
    actorId: admin.actor.userId,
    targetType: "product_chat",
    targetId: roomId,
    action: "trade_flow.revert",
    before: { trade_flow_status: flow, post_status: pMeta?.status ?? null, sold_buyer_id: pMeta?.sold_buyer_id ?? null },
    after: { trade_flow_status: "chatting", reason, post_id: postId, buyer_id: buyerId, removed_review_ids: removedReviewIds },
  });
  invalidateTradePostDetailSharedCache([postId]);
  return NextResponse.json({ ok: true, postId, roomId });
}
