import { POSTS_TABLE_READ, POSTS_TABLE_WRITE } from "@/lib/posts/posts-db-tables";

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireTradeChatAdmin } from "@/lib/admin/chat-admin/chat-admin-guards";
import type { AdminChatRoom, RoomStatus } from "@/lib/types/admin-chat";
import { ADMIN_LEGACY_PRODUCT_CHAT_LIST_LIMIT, CHAT_ROOM_ID_IN_CHUNK_SIZE, chunkIds } from "@/lib/chats/chat-list-limits";
import { requireSupabaseEnv } from "@/lib/env/runtime";
import { attachTradeMessengerRoomsToLegacyList } from "@/lib/admin-chats/trade-messenger-list";
import { adminServerText } from "@/lib/i18n/admin-server-language";

/** PostgREST 기본 max-rows — 이 이상이면 잘렸을 수 있다 */
const LEGACY_COUNT_ROW_CAP = 1000;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DB_ROOM_STATUS: Record<string, RoomStatus> = {
  active: "active",
  blocked: "blocked",
  report_hold: "reported",
  closed: "archived",
};


/**
 * 관리자 채팅 목록 (서비스 롤) — 관리자 세션
 */
export async function POST(req: NextRequest) {
  const admin = await requireTradeChatAdmin();
  if (!admin.ok) return admin.response;
  const supabaseEnv = requireSupabaseEnv({ requireAnonKey: true });
  if (!supabaseEnv.ok) {
    return NextResponse.json({ error: supabaseEnv.error }, { status: 500 });
  }

  const anon = createClient(supabaseEnv.url, supabaseEnv.anonKey);

  const supabase = supabaseEnv.serviceKey
    ? createClient(supabaseEnv.url, supabaseEnv.serviceKey, { auth: { persistSession: false } })
    : anon;
  const sb = supabase as import("@supabase/supabase-js").SupabaseClient<any>;
  // 레거시 거래 기록(설계 §3-6): CM FK 없는 행만 — 최신 N건 상한에 오래된 레거시 방이 빠지지 않게.
  const body = (await req.json().catch(() => ({}))) as { legacyOnly?: boolean };

  let roomQuery = sb
    .from("product_chats")
    .select(`
      id,
      post_id,
      seller_id,
      buyer_id,
      last_message_at,
      last_message_preview,
      created_at,
      community_messenger_room_id
    `)
    .order("last_message_at", { ascending: false, nullsFirst: false })
    .limit(ADMIN_LEGACY_PRODUCT_CHAT_LIST_LIMIT);
  if (body.legacyOnly === true) roomQuery = roomQuery.is("community_messenger_room_id", null);
  const { data: rooms, error: roomErr } = await roomQuery;

  if (roomErr) {
    return NextResponse.json(
      { error: await adminServerText("admin_api_chat_list_failed") },
      { status: 500 }
    );
  }

  if (!rooms?.length) {
    return NextResponse.json([]);
  }

  const postIds = [...new Set(rooms.map((r: { post_id: string }) => r.post_id))];
  const { data: posts } = await sb.from(POSTS_TABLE_READ).select("id, title").in("id", postIds);
  const postMap = new Map(
    (posts ?? []).map((p: { id: string; title: string }) => [p.id, p])
  );

  const roomIds = rooms.map((r: { id: string }) => r.id);
  /**
   * 최종 감사 B1: 방마다 count 1회(최대 200회 N+1) → 방 묶음(120개)마다 방 id 만 읽어 서버에서 센다.
   * 옛 거래 채팅 메시지는 운영 361건(2026-12-02) — 묶음 2회로 끝난다.
   */
  const countByRoom: Record<string, number> = {};
  const countChunks = chunkIds(roomIds, CHAT_ROOM_ID_IN_CHUNK_SIZE);
  const countResults = await Promise.all(
    countChunks.map((idChunk) => sb.from("product_chat_messages").select("product_chat_id").in("product_chat_id", idChunk))
  );
  for (let i = 0; i < countResults.length; i += 1) {
    const msgRows = (countResults[i].data ?? []) as Array<{ product_chat_id: string | null }>;
    if (msgRows.length >= LEGACY_COUNT_ROW_CAP) {
      /** 한 번에 읽는 행 상한(PostgREST max-rows 1000)에 닿으면 그 묶음만 예전처럼 방별 정확한 건수 */
      await Promise.all(
        countChunks[i].map(async (rid) => {
          const { count } = await sb
            .from("product_chat_messages")
            .select("id", { count: "exact", head: true })
            .eq("product_chat_id", rid);
          countByRoom[rid] = count ?? 0;
        })
      );
      continue;
    }
    for (const m of msgRows) {
      if (m.product_chat_id) countByRoom[m.product_chat_id] = (countByRoom[m.product_chat_id] ?? 0) + 1;
    }
  }

  const reportCountByRoom: Record<string, number> = {};
  for (const idChunk of chunkIds(roomIds, CHAT_ROOM_ID_IN_CHUNK_SIZE)) {
    const { data: reportRows } = await sb
      .from("reports")
      .select("room_id")
      .eq("target_type", "chat_room")
      .in("room_id", idChunk);
    (reportRows ?? []).forEach((r: { room_id: string | null }) => {
      if (r.room_id) reportCountByRoom[r.room_id] = (reportCountByRoom[r.room_id] ?? 0) + 1;
    });
  }

  // telRING SSOT (2026-12-02): 판매자·구매자 = 닉네임 (예전: 회원 ID 앞 8자리만 — 옛 채팅 기록 화면 「e7098c15」)
  const nickById = new Map<string, string>();
  {
    const ids = [
      ...new Set((rooms as Array<{ seller_id?: string | null; buyer_id?: string | null }>).flatMap((r) => [r.seller_id, r.buyer_id]).filter(Boolean)),
    ] as string[];
    for (const chunk of chunkIds(ids, CHAT_ROOM_ID_IN_CHUNK_SIZE)) {
      const { data: profs } = await sb.from("profiles").select("id, nickname, username").in("id", chunk);
      for (const p of (profs ?? []) as Array<{ id: string; nickname?: string | null; username?: string | null }>) {
        const label = (p.nickname ?? "").trim() || (p.username ?? "").trim();
        if (label) nickById.set(p.id, label);
      }
    }
  }
  const untitledPost = await adminServerText("admin_api_untitled_post");
  const list: AdminChatRoom[] = rooms.map(
    (r: {
      id: string;
      post_id: string;
      seller_id: string;
      buyer_id: string;
      room_status?: string;
      last_message_at: string | null;
      last_message_preview: string | null;
      created_at: string;
    }) => {
      const post = postMap.get(r.post_id);
      return {
        id: r.id,
        productId: r.post_id,
        productTitle: post?.title ?? untitledPost,
        productThumbnail: "",
        buyerId: r.buyer_id,
        buyerNickname: nickById.get(r.buyer_id) ?? r.buyer_id.slice(0, 8),
        sellerId: r.seller_id,
        sellerNickname: nickById.get(r.seller_id) ?? r.seller_id.slice(0, 8),
        lastMessage: r.last_message_preview ?? "",
        lastMessageAt: r.last_message_at ?? r.created_at,
        messageCount: countByRoom[r.id] ?? 0,
        reportCount: reportCountByRoom[r.id] ?? 0,
        roomStatus: DB_ROOM_STATUS[r.room_status ?? ""] ?? "active",
        createdAt: r.created_at,
        roomType: "item_trade",
        adminChatStorage: "product_chats",
      };
    }
  );

  // R1-B C-1: 사용자 방(CM) id·상태 — 조회 전용, 실패해도 목록은 반환
  const messengerByRoom = await attachTradeMessengerRoomsToLegacyList(
    sb,
    (rooms as Array<{ id: string; post_id: string; seller_id: string; buyer_id: string; community_messenger_room_id?: string | null }>).map(
      (r) => ({
        key: r.id,
        chatRoomId: null,
        productChatId: r.id,
        chatRoomFk: null,
        productChatFk: r.community_messenger_room_id ?? null,
        itemId: r.post_id,
        sellerId: r.seller_id,
        buyerId: r.buyer_id,
      })
    )
  ).catch(() => new Map());
  return NextResponse.json(
    list.map((row) => {
      const m = messengerByRoom.get(row.id);
      return m
        ? { ...row, messengerRoomId: m.roomId, roomStatus: m.roomStatus, isReadonly: m.isReadonly }
        : { ...row, messengerRoomId: null };
    })
  );
}
