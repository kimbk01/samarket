import { POSTS_TABLE_READ, POSTS_TABLE_WRITE } from "@/lib/posts/posts-db-tables";
import { adminServerText } from "@/lib/i18n/admin-server-language";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/chat/rooms — 관리자 채팅방 목록 (관리자 세션)
 * Query: roomType, tradeStatus, requestStatus, blocked, hasReport, limit, cursor
 */
import { NextRequest, NextResponse } from "next/server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { requireTradeChatAdmin, tradeChatRoomTypeForbidden } from "@/lib/admin/chat-admin/chat-admin-guards";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { CHAT_ROOM_ID_IN_CHUNK_SIZE, chunkIds } from "@/lib/chats/chat-list-limits";
import { labelFromDisplayAndUsername } from "@/lib/users/user-label";
import { attachTradeMessengerRoomsToLegacyList } from "@/lib/admin-chats/trade-messenger-list";

export async function GET(req: NextRequest) {
  const admin = await requireTradeChatAdmin();
  if (!admin.ok) return admin.response;

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ error: await adminServerText("admin_api_server_config_required") }, { status: 500 });
  }

  const sbAny = sb;

  const roomType = req.nextUrl.searchParams.get("roomType")?.trim();
  // 재감사 v2 §4-4: O-2(관리자 전원)는 거래 방 목록만 — 다른 방 종류 목록·미리보기는 chats 키
  const roomTypeBlocked = tradeChatRoomTypeForbidden(admin.actor, roomType);
  if (roomTypeBlocked) return roomTypeBlocked;
  const contextType = req.nextUrl.searchParams.get("contextType")?.trim();
  const tradeStatus = req.nextUrl.searchParams.get("tradeStatus")?.trim();
  const requestStatus = req.nextUrl.searchParams.get("requestStatus")?.trim();
  const blocked = req.nextUrl.searchParams.get("blocked");
  const hasReport = req.nextUrl.searchParams.get("hasReport") === "true";
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit")) || 50, 100);
  const cursor = req.nextUrl.searchParams.get("cursor")?.trim();

  let q = sbAny
    .from("chat_rooms")
    .select(
      "id, room_type, item_id, context_type, seller_id, buyer_id, initiator_id, peer_id, request_status, trade_status, last_message_at, last_message_preview, is_blocked, is_locked, created_at, related_post_id, related_group_id, related_business_id, community_messenger_room_id"
    )
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(limit + 1);
  if (roomType) q = q.eq("room_type", roomType);
  else q = q.eq("room_type", "item_trade");
  if (contextType) q = q.eq("context_type", contextType);
  // 레거시 거래 기록(설계 §3-6): CM FK 없는 방만.
  if (req.nextUrl.searchParams.get("legacyOnly") === "1") q = q.is("community_messenger_room_id", null);
  if (tradeStatus) q = q.eq("trade_status", tradeStatus);
  if (requestStatus) q = q.eq("request_status", requestStatus);
  if (blocked === "true") q = q.eq("is_blocked", true);
  if (blocked === "false") q = q.eq("is_blocked", false);
  if (cursor) {
    const { data: cur } = await sbAny.from("chat_rooms").select("last_message_at").eq("id", cursor).maybeSingle();
    if (cur && (cur as { last_message_at: string }).last_message_at) {
      q = q.lt("last_message_at", (cur as { last_message_at: string }).last_message_at);
    }
  }
  const { data: rooms, error } = await q;
  if (error) return internalErrorResponse("load_failed", "[/api/admin/chat/rooms GET]", error);
  const list = (rooms ?? []).slice(0, limit) as {
    id: string;
    room_type?: string;
    item_id?: string | null;
    related_post_id?: string | null;
    related_group_id?: string | null;
    related_business_id?: string | null;
    initiator_id?: string | null;
    peer_id?: string | null;
    seller_id?: string | null;
    buyer_id?: string | null;
    context_type?: string | null;
    [k: string]: unknown;
  }[];
  const roomIds = list.map((r) => r.id);
  const itemIds = [...new Set(list.map((r) => r.item_id).filter(Boolean))] as string[];
  const relatedPostIds = [...new Set(list.map((r) => r.related_post_id).filter(Boolean))] as string[];
  const postIdsForTitles = [...new Set([...itemIds, ...relatedPostIds])];

  let titleByPostId: Record<string, string> = {};
  if (postIdsForTitles.length > 0) {
    const { data: posts } = await sbAny.from(POSTS_TABLE_READ).select("id, title").in("id", postIdsForTitles);
    titleByPostId = (posts ?? []).reduce(
      (acc: Record<string, string>, p: { id: string; title?: string }) => {
        acc[p.id] = p.title ?? "";
        return acc;
      },
      {}
    );
  }

  const userIds = [
    ...new Set(
      list.flatMap((r) => {
        const trade = r.room_type === "item_trade";
        const a = trade ? r.seller_id : r.initiator_id;
        const b = trade ? r.buyer_id : r.peer_id;
        return [a, b].filter(Boolean) as string[];
      })
    ),
  ];
  const nickByUserId: Record<string, string> = {};
  if (userIds.length > 0) {
    const [{ data: profiles }, { data: testUsers }] = await Promise.all([
      sbAny.from("profiles").select("id, display_name, nickname, username").in("id", userIds),
      sbAny.from("test_users").select("id, display_name, username").in("id", userIds),
    ]);
    (profiles ?? []).forEach(
      (p: { id: string; display_name?: string | null; nickname?: string | null; username?: string | null }) => {
        const base = (p.display_name ?? p.nickname ?? "").trim();
        const uname = (p.username ?? "").trim();
        nickByUserId[p.id] =
          labelFromDisplayAndUsername(base || null, uname || null) ||
          base ||
          uname ||
          p.id.slice(0, 8);
      }
    );
    (testUsers ?? []).forEach((t: { id: string; display_name?: string; username?: string }) => {
      if (!nickByUserId[t.id]) {
        const base = (t.display_name ?? "").trim();
        const uname = (t.username ?? "").trim();
        nickByUserId[t.id] =
          labelFromDisplayAndUsername(base || null, uname || null) ||
          base ||
          uname ||
          t.id.slice(0, 8);
      }
    });
  }

  const reportCountByRoomId: Record<string, number> = {};
  if (roomIds.length > 0) {
    for (const idChunk of chunkIds(roomIds, CHAT_ROOM_ID_IN_CHUNK_SIZE)) {
      const { data: reportRows } = await sbAny.from("chat_reports").select("room_id").in("room_id", idChunk);
      (reportRows ?? []).forEach((row: { room_id: string | null }) => {
        if (row.room_id) reportCountByRoomId[row.room_id] = (reportCountByRoomId[row.room_id] ?? 0) + 1;
      });
    }
  }

  const tradeChatTitle = await adminServerText("admin_api_trade_chat_title");
  let roomsWithMeta = list.map((r) => {
    const trade = r.room_type === "item_trade";
    const leftId = (trade ? r.seller_id : r.initiator_id) ?? "";
    const rightId = (trade ? r.buyer_id : r.peer_id) ?? "";
    let productTitle = "";
    if (r.item_id) productTitle = titleByPostId[r.item_id] ?? "";
    else if (r.related_post_id) productTitle = titleByPostId[r.related_post_id] ?? "";
    if (!productTitle && r.room_type === "item_trade") productTitle = tradeChatTitle;
    return {
      ...r,
      productTitle,
      sellerNickname: leftId ? nickByUserId[leftId] ?? leftId.slice(0, 8) : "",
      buyerNickname: rightId ? nickByUserId[rightId] ?? rightId.slice(0, 8) : "",
      reportCount: reportCountByRoomId[r.id] ?? 0,
    };
  });
  if (hasReport) roomsWithMeta = roomsWithMeta.filter((r) => (r.reportCount ?? 0) > 0);
  // R1-B C-1: 사용자 방(CM) id·상태 — 조회 전용, 실패해도 목록은 반환
  const messengerByRoom = await attachTradeMessengerRoomsToLegacyList(
    sbAny,
    roomsWithMeta.map((r) => ({
      key: r.id,
      chatRoomId: r.room_type === "item_trade" ? r.id : null,
      productChatId: null,
      chatRoomFk: (() => {
        const fk = (r as { community_messenger_room_id?: unknown }).community_messenger_room_id;
        return typeof fk === "string" ? fk : null;
      })(),
      productChatFk: null,
      itemId: r.item_id ?? null,
      sellerId: r.seller_id ?? null,
      buyerId: r.buyer_id ?? null,
    }))
  ).catch(() => new Map());
  roomsWithMeta = roomsWithMeta.map((r) => ({ ...r, messenger: messengerByRoom.get(r.id) ?? null }));
  const nextCursor = (rooms?.length ?? 0) > limit ? list[list.length - 1]?.id : null;
  return NextResponse.json({ rooms: roomsWithMeta, nextCursor });
}
