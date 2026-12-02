/**
 * POST /api/chat/item/start 와 /api/trade/chat/entry/resolve 가 공유하는 본문.
 * resolve 에서 내부 HTTP hop 없이 직접 호출해 지연을 줄인다.
 */
import { getAppSettingsServer } from "@/lib/admin-settings/get-app-settings-server";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { assertVerifiedMemberForAction } from "@/lib/auth/member-access";
import { ensureMessengerRoomIdForItemTrade } from "@/lib/trade/ensure-messenger-room-for-trade-chat";
import { persistProductChatMessengerRoomId } from "@/lib/trade/persist-trade-messenger-room-link";
import { postAuthorUserId } from "@/lib/chats/resolve-author-nickname";
import { shouldBlockNewItemChatForBuyer } from "@/lib/trade/reserved-item-chat";
import { parsePostMetaField } from "@/lib/chats/chat-product-from-post";
import { fetchPostRowForTradeChatById } from "@/lib/posts/fetch-post-row-for-trade-chat";
import { isPostgresUniqueViolation } from "@/lib/postgres/unique-violation";
import type { TradeEntryPerfTrace } from "@/lib/trade/trade-entry-perf-log";
import { isBlockedEitherWay } from "@/lib/community-messenger/social-relations";
import { loadActiveTradeRestriction } from "@/lib/trade/trade-activity-restriction";
import { requireSignupCompleteForUser } from "@/lib/auth/require-signup-complete-api";
import { enforceTradeChatNewRoomQuota } from "@/lib/security/rate-limit-presets";

export type ItemTradeChatStartCoreResult =
  | {
      ok: true;
      httpStatus: 200;
      body: {
        ok: true;
        roomId: string;
        messengerRoomId?: string;
        tradeChatKind?: "job";
      };
    }
  /** 실패 `error`·`code` = 오류 코드(화면 문구는 `tradeChatEntryErrorText`) — 회원 검증 실패는 그 모듈 값 그대로 */
  | { ok: false; httpStatus: number; body: { ok: false; error: string; code?: string } };

function trimMessengerCol(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const t = raw.trim();
  return t || "";
}

function trimMid(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const t = raw.trim();
  return t || undefined;
}

/** 메신저·`product_chats` 연결은 요청 경로에서 동기 처리 — 여기서는 감사 로그만 비동기 */
function schedulePostItemTradeRoomEventLog(
  sbAny: Parameters<typeof ensureMessengerRoomIdForItemTrade>[0],
  buyerId: string,
  itemId: string,
  chatRoomId: string,
  eventType: "room_reopened" | "room_created"
): void {
  after(async () => {
    try {
      await sbAny.from("chat_event_logs").insert({
        room_id: chatRoomId,
        event_type: eventType,
        actor_user_id: buyerId,
        metadata: eventType === "room_created" ? { item_id: itemId } : {},
      });
    } catch {
      /* ignore */
    }
  });
}

async function buildJsonForExistingItemTradeRoom(
  sbAny: SupabaseClient<any>,
  args: {
    existingRoomId: string;
    buyerId: string;
    itemId: string;
    sellerId: string;
    postRow: Record<string, unknown>;
    perf: TradeEntryPerfTrace | null;
  }
): Promise<ItemTradeChatStartCoreResult> {
  const { existingRoomId, buyerId, itemId, sellerId, postRow, perf } = args;

  const now = new Date().toISOString();
  perf?.mark("room_existing_parallel_load");
  const [participantsRes, linkQuickRes, pcRowRes] = await Promise.all([
    sbAny
      .from("chat_room_participants")
      .select("id, hidden, left_at, unread_count, reopen_count")
      .eq("room_id", existingRoomId),
    sbAny
      .from("chat_rooms")
      .update({ reopened_at: now, updated_at: now })
      .eq("id", existingRoomId)
      .select("community_messenger_room_id")
      .maybeSingle(),
    sbAny
      .from("product_chats")
      .select("id, community_messenger_room_id, buyer_left_at, seller_left_at")
      .eq("post_id", itemId)
      .eq("seller_id", sellerId)
      .eq("buyer_id", buyerId)
      .maybeSingle(),
  ]);
  perf?.noteDbRoundTrip(3);

  const participants = participantsRes.data;
  const hiddenOrLeftParticipants = (participants ?? []).filter((p) => {
    const part = p as { hidden?: boolean; left_at?: string | null };
    return part.hidden || Boolean(part.left_at);
  }) as { id: string; reopen_count?: number }[];
  if (hiddenOrLeftParticipants.length > 0) {
    perf?.mark("room_existing_participants_reopen_updates_start");
    await Promise.all(
      hiddenOrLeftParticipants.map((part) =>
        sbAny
          .from("chat_room_participants")
          .update({
            hidden: false,
            left_at: null,
            is_active: true,
            reopen_count: (part.reopen_count ?? 0) + 1,
            updated_at: now,
          })
          .eq("id", part.id)
      )
    );
    perf?.noteDbRoundTrip(hiddenOrLeftParticipants.length);
    perf?.mark("room_existing_participants_reopen_updates_done");
  } else {
    perf?.mark("room_existing_participants_load");
  }

  /**
   * Reopen must also clear product_chats.*_left_at. Otherwise CM send still fails with
   * trade_sender_left while legacy chat_room_participants are already reactivated.
   */
  {
    const pcLeft = pcRowRes.data as {
      id?: string;
      buyer_left_at?: string | null;
      seller_left_at?: string | null;
    } | null;
    const pcLeftId = typeof pcLeft?.id === "string" ? pcLeft.id.trim() : "";
    if (
      pcLeftId &&
      (Boolean(pcLeft?.buyer_left_at) || Boolean(pcLeft?.seller_left_at))
    ) {
      await sbAny
        .from("product_chats")
        .update({
          buyer_left_at: null,
          seller_left_at: null,
          updated_at: now,
        })
        .eq("id", pcLeftId);
      perf?.noteDbRoundTrip(1);
    }
  }

  const quickMessengerId = trimMessengerCol(
    (linkQuickRes.data as { community_messenger_room_id?: unknown } | null)?.community_messenger_room_id
  );
  perf?.mark("room_existing_chat_rooms_link_select");

  const pcRow = pcRowRes.data as { id?: string; community_messenger_room_id?: unknown } | null;
  const pcId = trimMid(pcRow?.id);
  const onPc = trimMid(pcRow?.community_messenger_room_id);

  let messengerOut = quickMessengerId;

  if (quickMessengerId && pcId && onPc === quickMessengerId) {
    perf?.mark("messenger_room_existing_fast_path_aligned");
    /**
     * Aligned FK fast path must still restore CM membership after leave
     * (`community_messenger_participants` deleted; room id retained).
     */
    await ensureMessengerRoomIdForItemTrade(sbAny, buyerId, itemId, sellerId, existingRoomId, {
      knownMessengerRoomId: quickMessengerId,
      perf,
    }).catch(() => undefined);
  } else if (quickMessengerId && pcId && !onPc) {
    perf?.mark("messenger_existing_fast_path_pc_backfill");
    await persistProductChatMessengerRoomId(sbAny, pcId, quickMessengerId);
    perf?.noteDbRoundTrip(1);
    await ensureMessengerRoomIdForItemTrade(sbAny, buyerId, itemId, sellerId, existingRoomId, {
      knownMessengerRoomId: quickMessengerId,
      perf,
    }).catch(() => undefined);
  } else if (quickMessengerId && !pcId) {
    perf?.mark("messenger_room_existing_fast_path_pc_ensure");
    const messengerRoomIdResolved = await ensureMessengerRoomIdForItemTrade(
      sbAny,
      buyerId,
      itemId,
      sellerId,
      existingRoomId,
      { knownMessengerRoomId: quickMessengerId, perf }
    ).catch(() => undefined);
    messengerOut = trimMessengerCol(messengerRoomIdResolved) || quickMessengerId;
  } else {
    perf?.mark("messenger_room_ensure_sync");
    const messengerRoomIdResolved = await ensureMessengerRoomIdForItemTrade(
      sbAny,
      buyerId,
      itemId,
      sellerId,
      existingRoomId,
      { knownMessengerRoomId: quickMessengerId || undefined, perf }
    ).catch(() => undefined);
    messengerOut = trimMessengerCol(messengerRoomIdResolved) || quickMessengerId;
  }

  perf?.mark("messenger_room_schedule_after");
  schedulePostItemTradeRoomEventLog(sbAny, buyerId, itemId, existingRoomId, "room_reopened");

  const metaEx = parsePostMetaField(postRow.meta);
  const tradeChatKind =
    String(metaEx.trade_chat_kind ?? "").toLowerCase() === "job" ? "job" : undefined;
  perf?.mark("response_payload_existing");

  return {
    ok: true,
    httpStatus: 200,
    body: {
      ok: true,
      roomId: existingRoomId,
      ...(messengerOut ? { messengerRoomId: messengerOut } : {}),
      ...(tradeChatKind ? { tradeChatKind } : {}),
    },
  };
}

/**
 * 구매자 세션 기준 item_trade 방 시작/재사용 (auth·세션은 호출자가 통과시킨 뒤 호출).
 */
export async function runItemTradeChatStartCore(args: {
  buyerId: string;
  itemId: string;
  sb: SupabaseClient<any>;
  perf?: TradeEntryPerfTrace | null;
}): Promise<ItemTradeChatStartCoreResult> {
  const { buyerId, itemId, sb: sbAny, perf = null } = args;

  perf?.mark("item_access_and_post_parallel");
  const [access, post, tradeRestriction] = await Promise.all([
    assertVerifiedMemberForAction(sbAny as never, buyerId),
    fetchPostRowForTradeChatById(sbAny, itemId),
    // 거래 활동 제한(채팅) — 설계 v2 §C-5. 같은 병렬 묶음에서 조회 (추가 왕복 없음)
    loadActiveTradeRestriction(sbAny, buyerId, "chat"),
  ]);
  if (!access.ok) {
    return { ok: false, httpStatus: access.status, body: { ok: false, error: access.error } };
  }
  if (tradeRestriction) {
    return {
      ok: false,
      httpStatus: 403,
      body: { ok: false, error: "trade_chat_restricted", code: "trade_chat_restricted" },
    };
  }

  perf?.mark("item_post_validate");
  if (!post) {
    return { ok: false, httpStatus: 404, body: { ok: false, error: "product_not_found", code: "product_not_found" } };
  }
  const row = post as Record<string, unknown>;
  const sellerId = postAuthorUserId(row) ?? "";
  if (!sellerId) {
    return { ok: false, httpStatus: 400, body: { ok: false, error: "product_invalid", code: "product_invalid" } };
  }

  if (sellerId === buyerId) {
    return { ok: false, httpStatus: 400, body: { ok: false, error: "own_product_chat", code: "own_product_chat" } };
  }
  if (row.is_deleted === true || row.status === "hidden" || row.visibility === "hidden") {
    return { ok: false, httpStatus: 400, body: { ok: false, error: "product_unavailable", code: "product_unavailable" } };
  }

  perf?.mark("blocks_and_existing_room_parallel");
  const [blockedEitherWay, existingRes] = await Promise.all([
    isBlockedEitherWay(buyerId, sellerId),
    sbAny
      .from("chat_rooms")
      .select("id")
      .eq("room_type", "item_trade")
      .eq("item_id", itemId)
      .eq("seller_id", sellerId)
      .eq("buyer_id", buyerId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (blockedEitherWay) {
    return { ok: false, httpStatus: 403, body: { ok: false, error: "blocked_relation", code: "blocked_relation" } };
  }

  const existing = existingRes.data as { id?: string } | null;

  /** 기존 방은 예약·판매완료와 관계없이 이어간다 (TM-39 — 차단 검사는 위에서 끝남) */
  if (existing?.id) {
    return buildJsonForExistingItemTradeRoom(sbAny, {
      existingRoomId: existing.id,
      buyerId,
      itemId,
      sellerId,
      postRow: row,
      perf,
    });
  }

  /** 새 방만 차단: 다른 구매자와 예약 중 */
  if (shouldBlockNewItemChatForBuyer(row as Record<string, unknown>, buyerId)) {
    return {
      ok: false,
      httpStatus: 403,
      body: { ok: false, error: "item_reserved_other_buyer", code: "item_reserved_other_buyer" },
    };
  }

  /**
   * 새 방만 차단: 관리자 거래 설정 「거래 채팅 사용」 꺼짐 (재감사 v2 G-1 — 상세 CTA `chatEnabled` 와 같은 기준).
   * 기존 방 재진입은 위에서 이미 반환(진행 중 거래 대화는 끊지 않음).
   */
  const settings = await getAppSettingsServer(sbAny as never);
  if (settings.chatEnabled === false) {
    return { ok: false, httpStatus: 403, body: { ok: false, error: "trade_chat_disabled", code: "trade_chat_disabled" } };
  }

  /** 새 방만 차단: 판매완료 (관리자 「판매 후 채팅 허용」 예외 — 상세 CTA 와 같은 기준, TM-21) */
  if (row.status === "sold") {
    if (settings.allowChatAfterSold !== true) {
      return { ok: false, httpStatus: 403, body: { ok: false, error: "product_sold", code: "product_sold" } };
    }
  }

  /** 거래 C-3: 새 방 생성 경로만 — 가입 완료(약관 동의) 검사 + 생성 횟수 제한 (기존 방 재진입은 위에서 이미 반환) */
  const signupGate = await requireSignupCompleteForUser(sbAny as never, buyerId);
  if (!signupGate.ok) {
    return { ok: false, httpStatus: 403, body: { ok: false, error: "signup_incomplete" } };
  }
  const newRoomQuota = await enforceTradeChatNewRoomQuota(buyerId);
  if (!newRoomQuota.ok) {
    return {
      ok: false,
      httpStatus: 429,
      body: { ok: false, error: "too_many_requests", code: "too_many_requests" },
    };
  }

  perf?.mark("room_insert_new");
  const { data: insertedRoom, error: insertRoomErr } = await sbAny
    .from("chat_rooms")
    .insert({
      room_type: "item_trade",
      item_id: itemId,
      seller_id: sellerId,
      buyer_id: buyerId,
      initiator_id: buyerId,
      peer_id: sellerId,
      request_status: "none",
      trade_status: "inquiry",
    })
    .select("id")
    .single();

  if (insertRoomErr && isPostgresUniqueViolation(insertRoomErr)) {
    perf?.mark("room_insert_race_retry_select");
    const { data: afterRace } = await sbAny
      .from("chat_rooms")
      .select("id")
      .eq("room_type", "item_trade")
      .eq("item_id", itemId)
      .eq("seller_id", sellerId)
      .eq("buyer_id", buyerId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const raceId = (afterRace as { id?: string } | null)?.id;
    if (raceId) {
      return buildJsonForExistingItemTradeRoom(sbAny, {
        existingRoomId: raceId,
        buyerId,
        itemId,
        sellerId,
        postRow: row,
        perf,
      });
    }
  }

  if (insertRoomErr || !insertedRoom?.id) {
    if (insertRoomErr) console.error("[item-trade-chat-start] room insert failed", { code: (insertRoomErr as { code?: string }).code, message: insertRoomErr.message });
    return {
      ok: false,
      httpStatus: 500,
      body: { ok: false, error: "chat_room_create_failed", code: "chat_room_create_failed" },
    };
  }
  const roomId = insertedRoom.id as string;

  perf?.mark("participants_insert");
  const now = new Date().toISOString();
  const { error: insertPartErr } = await sbAny.from("chat_room_participants").insert([
    { room_id: roomId, user_id: sellerId, role_in_room: "seller", is_active: true, hidden: false },
    { room_id: roomId, user_id: buyerId, role_in_room: "buyer", is_active: true, hidden: false },
  ]);

  if (insertPartErr) {
    console.error("[item-trade-chat-start] participant insert failed", { code: (insertPartErr as { code?: string }).code, message: insertPartErr.message });
    return {
      ok: false,
      httpStatus: 500,
      body: { ok: false, error: "participant_insert_failed", code: "participant_insert_failed" },
    };
  }

  perf?.mark("messenger_ensure_sync_new_room");
  const messengerRoomIdNew = await ensureMessengerRoomIdForItemTrade(
    sbAny,
    buyerId,
    itemId,
    sellerId,
    roomId,
    { perf }
  ).catch(() => undefined);
  perf?.mark("messenger_schedule_after_new_room");
  schedulePostItemTradeRoomEventLog(sbAny, buyerId, itemId, roomId, "room_created");

  const metaNew = parsePostMetaField(row.meta);
  const tradeChatKind =
    String(metaNew.trade_chat_kind ?? "").toLowerCase() === "job" ? "job" : undefined;
  perf?.mark("response_payload_new_room");

  return {
    ok: true,
    httpStatus: 200,
    body: {
      ok: true,
      roomId,
      ...(trimMessengerCol(messengerRoomIdNew) ? { messengerRoomId: trimMessengerCol(messengerRoomIdNew) } : {}),
      ...(tradeChatKind ? { tradeChatKind } : {}),
    },
  };
}
