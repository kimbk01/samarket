/**
 * WP-6 / CHAT-02 — 모든 전송 경로 공통 송신 허용 가드.
 *
 * 과거: 차단·거래 가드가 텍스트 전송에만 있고 이미지·파일·음성·스티커·게시글 공유에는
 * 빠져 있었다(주문 종료 잠금도 텍스트/타입 RPC 에만). 6개 전송 경로가 모두 이 함수를
 * 호출해 동일 순서로 검사한다: 참여 → 방 상태(archived 포함) → 차단 → 거래 상태 → 주문 종료.
 *
 * 업로드가 있는 route 는 **업로드 전에** 호출한다(고아 파일 방지에도 기여).
 * DB RPC(text/append)도 동일 가드를 갖지만, 이 함수는 조기·일관 거부와 업로드 전 차단을 담당한다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertActiveGroupMembershipIfGroup } from "@/lib/community-messenger/group/group-active-membership-gate";
import { assertDirectRoomCommunicationNotBlocked } from "@/lib/community-messenger/direct-room-communication-gate";
import { shouldApplyCommunityDirectSocialBlockGate } from "@/lib/community-messenger/server/community-direct-social-block-gate";
import { loadActiveTradeRestriction } from "@/lib/trade/trade-activity-restriction-core";
import { chatBanAppliesToRoom, loadActiveChatBan } from "@/lib/community-messenger/chat-ban/chat-ban-core";

/** 주문이 끝나 대화가 닫히는 주문 상태 — 어드민 「대화 가능 여부」 표시도 같은 집합을 읽는다. */
export const STORE_ORDER_CHAT_CLOSED_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "cancelled",
  "COMPLETED",
  "CANCELLED",
  "Completed",
  "Cancelled",
]);


export type MessengerSendGuardError =
  | "room_not_found"
  | "room_deleted"
  | "room_blocked"
  | "room_archived"
  | "room_readonly"
  | "forbidden"
  | "blocked_target"
  /** §14-5: 내 친구 요청을 상대가 거절 */
  | "rejected_by_peer"
  | "trade_chat_mode_locked"
  | "trade_flow_not_chatting"
  | "trade_sender_left"
  | "trade_seller_closed"
  | "trade_restricted"
  /** telRING 채팅 이용 제한 (`sanctions.chat_ban`) — 일반 1:1·그룹·거래 방 */
  | "chat_restricted"
  | "store_order_chat_closed";

/**
 * F3(2026-11-25) — 가드가 이미 읽은 방 행. 사진·동영상 보내기가 방을 다시 읽지 않고
 * 전송 RPC·알림·방 bump 에 그대로 넘긴다(글 보내기 RPC 반환값과 같은 필드).
 */
export type MessengerSendKnownRoom = {
  roomType: string | null;
  chatDomain: string | null;
  directKey: string | null;
  domainIdentityKey: string | null;
  domainIdentity: string | null;
};

export type MessengerSendGuardResult =
  | {
      ok: true;
      roomType: string | null;
      room: MessengerSendKnownRoom;
      /** S-1: 상대가 나간 일반 1:1 — 저장 전에 되살릴 상대(이 함수는 판정만, 쓰기는 `prepareMessengerRoomSend`) */
      readmitPeerUserId?: string | null;
    }
  | { ok: false; error: MessengerSendGuardError };

function s(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * 단일 전송 허용 판정. 서비스 롤 supabase 클라이언트를 받는다.
 */
export async function assertMessengerRoomSendAllowed(input: {
  supabase: SupabaseClient<any>;
  userId: string;
  roomId: string;
}): Promise<MessengerSendGuardResult> {
  const sb = input.supabase;
  const userId = s(input.userId);
  const roomId = s(input.roomId);
  if (!userId || !roomId) return { ok: false, error: "room_not_found" };

  // 1) 참여 여부 + 방 상태 + 거래/주문 메타를 한 번에 로드
  const [{ data: roomRow }, { data: partRow }, { data: pcRow }, { data: orderRow }, activeChatBan] = await Promise.all([
    sb
      .from("community_messenger_rooms")
      .select("id, room_type, room_status, is_readonly, deleted_at, chat_domain, direct_key, domain_identity_key, domain_identity")
      .eq("id", roomId)
      .maybeSingle(),
    sb
      .from("community_messenger_participants")
      .select("left_at")
      .eq("room_id", roomId)
      .eq("user_id", userId)
      .maybeSingle(),
    sb
      .from("product_chats")
      .select("seller_id, buyer_id, seller_left_at, buyer_left_at, trade_flow_status, chat_mode")
      .eq("community_messenger_room_id", roomId)
      .limit(1)
      .maybeSingle(),
    sb
      .from("store_orders")
      .select("order_status")
      .eq("community_messenger_room_id", roomId)
      .limit(1)
      .maybeSingle(),
    // telRING 채팅 이용 제한 — 같은 병렬 묶음에서 1회 조회 (오류 시 허용)
    loadActiveChatBan(sb as SupabaseClient, userId),
  ]);

  if (!roomRow) return { ok: false, error: "room_not_found" };
  const roomType = s((roomRow as { room_type?: unknown }).room_type) || null;
  const chatDomain = s((roomRow as { chat_domain?: unknown }).chat_domain) || null;
  const directKey = s((roomRow as { direct_key?: unknown }).direct_key) || null;

  // 2) 방 상태 (deleted → blocked → archived → readonly)
  if (s((roomRow as { deleted_at?: unknown }).deleted_at)) return { ok: false, error: "room_deleted" };
  const roomStatus = s((roomRow as { room_status?: unknown }).room_status).toLowerCase();
  if (roomStatus === "blocked") return { ok: false, error: "room_blocked" };
  if (roomStatus === "archived") return { ok: false, error: "room_archived" };
  if ((roomRow as { is_readonly?: unknown }).is_readonly === true) return { ok: false, error: "room_readonly" };

  // 그룹: 활성 멤버십(ban 포함) / 비그룹: 참여 행 존재
  const isGroup = roomType === "private_group" || roomType === "open_group";
  if (isGroup) {
    const g = await assertActiveGroupMembershipIfGroup({ userId, roomId, supabase: sb, roomType });
    if (!g.ok) return { ok: false, error: g.error === "user_banned" ? "forbidden" : "room_not_found" };
  } else {
    if (!partRow) return { ok: false, error: "room_not_found" };
    if (s((partRow as { left_at?: unknown }).left_at)) return { ok: false, error: "forbidden" };
  }

  // 3) 차단 — community 일반 1:1 만 (거래·주문은 연결·키·chat_domain 증거로 제외; 불명확 시 우회 금지)
  const domainEvidence = {
    roomType,
    chatDomain,
    directKey,
    hasProductChatLink: Boolean(pcRow),
    hasStoreOrderLink: Boolean(orderRow),
  };
  let readmitPeerUserId: string | null = null;
  if (shouldApplyCommunityDirectSocialBlockGate(domainEvidence)) {
    const blk = await assertDirectRoomCommunicationNotBlocked({
      viewerUserId: userId,
      roomId,
      supabase: sb,
      domainEvidence,
    });
    if (!blk.ok) return { ok: false, error: blk.error };
    readmitPeerUserId = blk.readmitPeerUserId ?? null;
  }

  // 3-b) 채팅 이용 제한 (관리자 제재) — 배달 주문 방 제외
  if (activeChatBan && chatBanAppliesToRoom({ chatDomain, hasStoreOrderLink: Boolean(orderRow) })) {
    return { ok: false, error: "chat_restricted" };
  }

  // 4) 거래 상태 (product_chats)
  if (pcRow) {
    const sellerId = s((pcRow as { seller_id?: unknown }).seller_id);
    const buyerId = s((pcRow as { buyer_id?: unknown }).buyer_id);
    const sellerLeft = s((pcRow as { seller_left_at?: unknown }).seller_left_at);
    const buyerLeft = s((pcRow as { buyer_left_at?: unknown }).buyer_left_at);
    const flow = (s((pcRow as { trade_flow_status?: unknown }).trade_flow_status) || "chatting").toLowerCase();
    const mode = (s((pcRow as { chat_mode?: unknown }).chat_mode) || "open").toLowerCase();
    if (sellerId) {
      if (mode === "limited" || mode === "readonly") return { ok: false, error: "trade_chat_mode_locked" };
      if (flow !== "chatting") return { ok: false, error: "trade_flow_not_chatting" };
      if (userId === sellerId && sellerLeft) return { ok: false, error: "trade_sender_left" };
      if (userId === buyerId && buyerLeft) return { ok: false, error: "trade_sender_left" };
      if (userId === buyerId && sellerLeft) return { ok: false, error: "trade_seller_closed" };
      // 거래 활동 제한(채팅) — 거래 방에서만 조회 (설계 v2 §C-5 · D-19)
      if (await loadActiveTradeRestriction(sb, userId, "chat")) return { ok: false, error: "trade_restricted" };
    }
  }

  // 5) 주문 종료 (completed/cancelled store_order)
  const orderStatus = s((orderRow as { order_status?: unknown } | null)?.order_status);
  if (orderStatus && STORE_ORDER_CHAT_CLOSED_STATUSES.has(orderStatus)) {
    return { ok: false, error: "store_order_chat_closed" };
  }

  return {
    ok: true,
    roomType,
    room: {
      roomType,
      chatDomain,
      directKey,
      domainIdentityKey: s((roomRow as { domain_identity_key?: unknown }).domain_identity_key) || null,
      domainIdentity: s((roomRow as { domain_identity?: unknown }).domain_identity) || null,
    },
    readmitPeerUserId,
  };
}
