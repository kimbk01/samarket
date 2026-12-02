/**
 * 관리자: 구매자 거래완료 확인 대체 처리 (seller_marked_done → buyer_confirmed, buyer_confirm_source=admin)
 * 분쟁(dispute) 거래도 관리자가 사유와 함께 「완료 확정」할 수 있다 — 재감사 v2 B-4 (거래 내역 분쟁 탭).
 * 최종 감사 D16: 글의 구매자(posts.sold_buyer_id)가 정해져 있으면 이 거래의 구매자와 같아야 한다(다르면 409).
 * 판매자·구매자 둘 다에게 알림(같은 알림 함수).
 * POST { roomId, reason }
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
import { fetchOpsTradePolicy, reviewDeadlineIsoFromNow } from "@/lib/trade/ops-trade-policy";
import { tradeChatNotificationHref } from "@/lib/chats/trade-chat-notification-href";
import { resolveTradeNotificationMessengerRoomId } from "@/lib/notifications/trade-notification-room-id-server";
import { appendUserNotification } from "@/lib/notifications/append-user-notification";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { notifySafeT } from "@/lib/notifications/notify-safe-translate";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { TRADE_DEAL_ADMIN_CONFIRMABLE_FLOWS } from "@/lib/admin/trade-flow/trade-deal-links";
import { POSTS_TABLE_READ } from "@/lib/posts/posts-db-tables";

/** 관리자 「완료 확정」 가능 상태 — 판매자 완료(구매자 확인 대기) · 분쟁 (화면과 같은 값) */
const ADMIN_CONFIRMABLE_FLOWS = new Set(TRADE_DEAL_ADMIN_CONFIRMABLE_FLOWS);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    .select("id, trade_flow_status, post_id, buyer_id, seller_id, community_messenger_room_id, seller_completed_at")
    .eq("id", roomId)
    .maybeSingle();

  if (pcErr || !pc) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_chat_room_not_found") }, { status: 404 });
  }

  const flow = String((pc as { trade_flow_status?: string }).trade_flow_status ?? "chatting");
  // 분쟁은 판매자가 완료를 누른 거래만 확정한다 — 구매자 문제 신고는 대화 중에도 분쟁을 만들 수 있어,
  // 판매자 완료 없이 확정하면 글 판매완료·구매자 칸과 어긋난다 (재검토 2-4).
  const sellerCompleted = Boolean((pc as { seller_completed_at?: string | null }).seller_completed_at);
  if (!ADMIN_CONFIRMABLE_FLOWS.has(flow) || (flow === "dispute" && !sellerCompleted)) {
    return NextResponse.json(
      { ok: false, error: await adminServerText("admin_api_trade_flow_only_seller_done") },
      { status: 409 }
    );
  }

  // D16: 글에 다른 구매자가 판매완료로 정해져 있으면 이 거래를 완료로 확정하지 않는다
  const postId = (pc as { post_id?: string | null }).post_id ?? null;
  const roomBuyerId = String((pc as { buyer_id?: string | null }).buyer_id ?? "");
  if (postId) {
    const { data: postRow, error: postErr } = await sbAny
      .from(POSTS_TABLE_READ)
      .select("id, sold_buyer_id")
      .eq("id", postId)
      .maybeSingle();
    if (postErr) {
      return NextResponse.json({ ok: false, error: "post_read_failed" }, { status: 500 });
    }
    const soldBuyer = (postRow as { sold_buyer_id?: string | null } | null)?.sold_buyer_id ?? null;
    if (soldBuyer && soldBuyer !== roomBuyerId) {
      return NextResponse.json(
        { ok: false, error: await adminServerText("admin_trade_v2_g_api_confirm_other_buyer") },
        { status: 409 }
      );
    }
  }

  const policy = await fetchOpsTradePolicy(sb);
  const now = new Date().toISOString();
  const reviewDeadlineAt = reviewDeadlineIsoFromNow(policy.buyerReviewDeadlineDays);

  const { data: updRows, error: updErr } = await sbAny
    .from("product_chats")
    .update({
      trade_flow_status: "buyer_confirmed",
      buyer_confirmed_at: now,
      buyer_confirm_source: "admin",
      review_deadline_at: reviewDeadlineAt,
      chat_mode: "open",
      updated_at: now,
    })
    .eq("id", roomId)
    .eq("trade_flow_status", flow)
    .select("id");

  if (updErr) {
    return NextResponse.json({ ok: false, error: "save_failed" }, { status: 500 });
  }
  if (!Array.isArray(updRows) || updRows.length === 0) {
    return NextResponse.json({ ok: false, error: "conflict" }, { status: 409 });
  }

  await appendAdminRouteAudit(sbAny, req, {
    actorId: admin.actor.userId,
    targetType: "product_chat",
    targetId: roomId,
    action: "trade_flow.confirm_buyer",
    before: { trade_flow_status: flow },
    after: { trade_flow_status: "buyer_confirmed", buyer_confirm_source: "admin", reason },
  });

  // 판매자·구매자 모두에게 같은 알림 (D16: 분쟁 건 구매자도 결과를 받는다)
  const linkUrl = tradeChatNotificationHref(
    await resolveTradeNotificationMessengerRoomId(
      sbAny,
      (pc as { community_messenger_room_id?: string | null }).community_messenger_room_id,
      roomId
    ).catch(() => roomId),
    "product_chat"
  );
  const sellerId = String((pc as { seller_id?: string | null }).seller_id ?? "");
  const recipients: { userId: string; dedupe: string }[] = [
    { userId: sellerId, dedupe: `admin-buyer-confirm:${roomId}` },
    { userId: roomBuyerId, dedupe: `admin-buyer-confirm-buyer:${roomId}` },
  ].filter((r) => Boolean(r.userId));
  for (const r of recipients) {
    try {
      const confirmLang = await loadNotificationUserLanguage(sbAny, r.userId);
      await appendUserNotification(sbAny, {
        user_id: r.userId,
        notification_type: "status",
        // 4절 문구 — 문구 모음 사용(받는 사람 언어)
        title: notifySafeT(confirmLang, "notify_trade_admin_buyer_confirmed_title"),
        body: notifySafeT(confirmLang, "notify_trade_admin_buyer_confirmed_body"),
        // B-08: 메신저 방 id 가 있으면 그 방으로(buyer-issue 와 같은 방식). FK 가 비면 내역·Admin 과 같은
        // 해석기로 정규 방 id 를 찾고, 그래도 없을 때만 거래방(product_chats) id.
        link_url: linkUrl,
        domain: "trade_chat",
        ref_id: roomId,
        dedupe_key: r.dedupe,
        push_kind: "trade",
        meta: {
          kind: "trade_completed",
          room_id: roomId,
          product_id: postId,
          admin_action: "buyer_confirmed",
        },
      });
    } catch {
      /* 알림 실패는 확정 결과를 바꾸지 않는다 */
    }
  }

  return NextResponse.json({ ok: true, tradeFlowStatus: "buyer_confirmed" });
}
