import { resolveRequestAppLanguageOr } from "@/lib/i18n/request-app-language";
import { translateBy } from "@/lib/i18n/translate-by";
import { NextRequest, NextResponse } from "next/server";
import { tradeApiError } from "@/lib/trade/trade-api-error-response";
import { requireAuthenticatedUserId } from "@/lib/auth/api-session";
import { getTradeServiceClient } from "@/lib/trade/service-supabase";
import { resolveProductChat } from "@/lib/trade/resolve-product-chat";
import { assertVerifiedMemberForAction } from "@/lib/auth/member-access";
import { tradeChatNotificationHref } from "@/lib/chats/trade-chat-notification-href";
import { appendUserNotification } from "@/lib/notifications/append-user-notification";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { notifySafeT } from "@/lib/notifications/notify-safe-translate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 구매자 문제있어요 — 분쟁 + 온도 보류 로그 + 신고 접수 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ roomId: string }> }
) {
  const sb = getTradeServiceClient();
  if (!sb) {
    return tradeApiError("service_unavailable", 500);
  }

  const { roomId } = await params;
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;
  const userId = auth.userId;
  let body: { detail?: string };
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const detail = typeof body.detail === "string" ? body.detail.trim().slice(0, 500) : "";
  if (!roomId?.trim()) {
    return tradeApiError("invalid_request", 400);
  }
  const access = await assertVerifiedMemberForAction(sb as any, userId);
  if (!access.ok) {
    return NextResponse.json({ ok: false, error: access.error }, { status: access.status });
  }

  const resolved = await resolveProductChat(sb, roomId.trim());
  if (!resolved) {
    return tradeApiError("chat_room_not_found", 404);
  }

  const pc = resolved.productChat;
  if (pc.buyer_id !== userId) {
    return tradeApiError("buyer_only", 403);
  }

  const sbAny = sb;
  const now = new Date().toISOString();

  await sbAny
    .from("product_chats")
    .update({
      trade_flow_status: "dispute",
      chat_mode: "open",
    })
    .eq("id", resolved.productChatId);

  /* Manner Battery SSOT: dispute/report is moderation process only — no reputation_logs score side-channel. */

  try {
    await sbAny.from("reports").insert({
      reporter_id: userId,
      target_type: "chat_room",
      target_id: resolved.productChatId,
      room_id: resolved.productChatId,
      product_id: pc.post_id,
      reason_code: "trade_dispute",
      reason_text: detail || translateBy(await resolveRequestAppLanguageOr("ko"), "trade_flow_buyer_issue_report_default"),
      status: "pending",
    });
  } catch {
    /* reports 테이블 없으면 무시 */
  }

  try {
    const cmRoomId = resolved.messengerRoomId?.trim() ?? "";
    if (!cmRoomId) {
      return NextResponse.json({ ok: true, tradeFlowStatus: "dispute" });
    }
    const issueLang = await loadNotificationUserLanguage(sbAny, pc.seller_id);
    await appendUserNotification(sbAny, {
      user_id: pc.seller_id,
      notification_type: "report",
      // 4절 문구 — 문구 모음 사용(받는 사람 언어)
      title: notifySafeT(issueLang, "notify_trade_dispute_received_title"),
      body: notifySafeT(issueLang, "notify_trade_dispute_received_body"),
      link_url: tradeChatNotificationHref(cmRoomId, "product_chat"),
      domain: "trade_chat",
      ref_id: cmRoomId,
      sender_id: userId,
      dedupe_key: `trade-dispute:${resolved.productChatId}:${userId}`,
      // N-08 — 거래 분쟁은 거래 도메인(trade_status): 거래 알림 설정·알림음 적용
      push_kind: "trade",
      meta: {
        kind: "trade_dispute",
        room_id: cmRoomId,
        product_id: pc.post_id,
        actor_id: userId,
      },
    });
  } catch {
    /* ignore */
  }

  /* Manner Battery SSOT: REPORT_CREATED is NOT score-eligible — no trust_events / no -5. */

  return NextResponse.json({ ok: true, tradeFlowStatus: "dispute" });
}
