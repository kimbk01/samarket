/**
 * POST /api/admin/chat/rooms/:id/messages/bulk-hide
 * Body: { reason: string } — 아직 숨기지 않은 메시지를 일괄 숨김 (시스템 메시지 제외)
 * R1-A: 권한 `chats` + 사유 2자 이상 + 상태 조건(is_hidden_by_admin=false) + audit_logs
 */
import { NextRequest, NextResponse } from "next/server";
import { chatAdminReasonRequired, requireTradeChatRoomAdmin } from "@/lib/admin/chat-admin/chat-admin-guards";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  CHAT_ADMIN_ACTION_REASON_MIN_LENGTH,
  CHAT_ADMIN_AUDIT_MESSAGE_HIDE,
  CHAT_ADMIN_AUDIT_MESSAGE_UNHIDE,
  isChatAdminReasonValid,
  normalizeChatAdminReason,
} from "@/lib/admin/chat-admin/chat-content-access-policy";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { bulkSetTradeMessengerMessagesHidden } from "@/lib/admin-chats/trade-messenger-bulk-hide";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { internalErrorResponse, serviceErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: roomId } = await params;
  // 재감사 v2 §4-4: O-2(관리자 전원)는 거래 방만 — 거래가 아닌 옛 방은 chats 키
  const admin = await requireTradeChatRoomAdmin(roomId);
  if (!admin.ok) return admin.response;

  const rid = roomId?.trim();
  if (!rid) return NextResponse.json({ ok: false, error: await adminServerText("admin_api_room_id_required") }, { status: 400 });

  let body: { reason?: string };
  try {
    body = await req.json().catch(() => ({}));
  } catch {
    body = {};
  }
  const reason = normalizeChatAdminReason(body.reason);
  if (!isChatAdminReasonValid(reason, CHAT_ADMIN_ACTION_REASON_MIN_LENGTH)) {
    return chatAdminReasonRequired(CHAT_ADMIN_ACTION_REASON_MIN_LENGTH);
  }

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_server_config_required") }, { status: 500 });
  }

  const sbAny = sb as any;
  // R1-B C-1: 사용자 방(CM) 메시지에 먼저 적용. 레거시 chat_messages 는 연결 room 이 있을 때만 동기.
  let messengerBulk: { messengerRoomId: string; count: number } | null = null;
  try {
    messengerBulk = await bulkSetTradeMessengerMessagesHidden(sbAny, req, {
      legacyId: rid,
      adminUserId: admin.actor.userId,
      hidden: true,
      reason: reason,
    });
  } catch (e) {
    return serviceErrorResponse(e instanceof Error ? e.message : String(e), 500, "save_failed", "[/api/admin/chat/rooms/[id]/messages/bulk-hide POST]");
  }
  const { data: room } = await sbAny.from("chat_rooms").select("id").eq("id", rid).maybeSingle();
  if (!room && messengerBulk) {
    return NextResponse.json({ ok: true, hidden_count: messengerBulk.count, messengerRoomId: messengerBulk.messengerRoomId });
  }
  if (!room) {
    return NextResponse.json({ ok: false, error: await adminServerText("admin_api_chat_room_not_found") }, { status: 404 });
  }

  const { data: updated, error } = await sbAny
    .from("chat_messages")
    .update({ is_hidden_by_admin: true, hidden_reason: reason })
    .eq("room_id", rid)
    .eq("is_hidden_by_admin", false)
    .neq("message_type", "system")
    .select("id");

  if (error) {
    return internalErrorResponse("save_failed", "[/api/admin/chat/rooms/[id]/messages/bulk-hide POST]", error);
  }

  const n = updated?.length ?? 0;
  try {
    await sbAny.from("chat_event_logs").insert({
      room_id: rid,
      event_type: "message_hidden",
      actor_admin_id: admin.actor.userId,
      metadata: { bulk: true, count: n, reason },
    });
  } catch {
    /* ignore */
  }

  await appendAdminRouteAudit(admin.sb, req, {
    actorId: admin.actor.userId,
    targetType: "chat_room",
    targetId: rid,
    action: `${CHAT_ADMIN_AUDIT_MESSAGE_HIDE}.bulk`,
    before: { is_hidden_by_admin: false, count: n },
    after: { is_hidden_by_admin: true, count: n, messageIds: (updated ?? []).slice(0, 200).map((m: { id: string }) => m.id), reason },
  });

  return NextResponse.json({
    ok: true,
    hidden_count: messengerBulk ? messengerBulk.count : n,
    messengerRoomId: messengerBulk?.messengerRoomId ?? null,
  });
}
