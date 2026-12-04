import type { SupabaseClient } from "@supabase/supabase-js";
import { shouldShowCommerceChatInList } from "@/lib/community-messenger/chat-room-list-lifecycle-policy";
import type { CommunityMessengerRoomSummary } from "@/lib/community-messenger/types";
import {
  loadUnreadParticipantRoomRows,
  type UnreadParticipantRoomRows,
} from "@/lib/notifications/load-unread-participant-room-rows";
import {
  parseOrderId,
  TRADE_STORE_ORDER_CHAT_DOMAINS,
} from "@/lib/notifications/load-trade-store-order-unread-room-facts-from-participants";

/**
 * D2 2단계 (Owner 「승인」 2026-11-19) — 쓰기 시점 배지 입력 표 `member_unread_room_inputs`.
 *
 * 표 1행 = 지금 배지 로더가 요청마다 읽는 입력(참가자 안 읽음 · 방 종류/식별 키/삭제/내용 유무 · 주문 구매자/매장 · 매장 주인).
 * 이 행들을 기존 로더 입력 모양(`UnreadParticipantRoomRows` + 주문 지도)으로 되돌려 **같은 판정 함수**에 넣는다.
 * 2-b 단계: 배지 계산이 표본 요청에서 기존 로더 결과와 비교만 한다(화면 불변).
 *
 * 설계: docs/audit/supabase-request-surge-2026-11-18/d2-stage2-design-2026-11-19.md
 */

export type MemberUnreadRoomInputRow = {
  user_id: string;
  room_id: string;
  unread_count: number;
  chat_domain: string | null;
  domain_identity_key: string | null;
  room_deleted: boolean;
  last_message_has_content: boolean;
  order_id: string | null;
  order_buyer_user_id: string | null;
  order_store_id: string | null;
  store_owner_user_id: string | null;
  /** C안 (2026-12-04) — 목록 숨김 판정 입력. 마이그레이션 적용 전 행에는 없을 수 있다. */
  order_status?: string | null;
  order_completed_at?: string | null;
  trade_flow_status?: string | null;
  trade_completed_at?: string | null;
};

export type MemberUnreadRoomInputsAsLoaderInput = {
  loaded: UnreadParticipantRoomRows;
  orderMaps: {
    orderBuyerById: Record<string, string>;
    orderStoreById: Record<string, string>;
    storeOwnerById: Record<string, string>;
  };
};

const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * 표 행 → 기존 로더 입력.
 * - parts: `unread_count > 0 AND left_at IS NULL` 행만 표에 있으므로 left_at = null.
 * - rooms: 삭제면 deleted_at 에 표시 문자열, 내용 유무는 last_message 에 "·"(있음) / ""(없음) — 판정 함수가 trim 으로 같은 결과.
 * - 주문 지도: 거래·주문 방 중 TS `parseOrderId` 와 같은 주문 id 이고, 주문이 있을 때만(없으면 기존 조회처럼 키 없음).
 */
/**
 * telRING 배지 감사 C안 (Owner 「네, 모두 진행」 2026-12-04) — 배지 = 목록 같은 규칙.
 * 거래방·내 주문(구매자) 방이 목록에서 숨는 방이면(완료 7일 초과·주문 대기/취소/환불) 배지에서도 뺀다.
 * 판정은 목록과 **같은 함수** `shouldShowCommerceChatInList` 에 표의 원장 칸만 넣어 한다.
 * 매장 주인 쪽(사장님 주문 채팅)은 이 목록 규칙 대상이 아니므로 그대로 둔다.
 */
export function memberUnreadRoomInputHiddenFromCommerceList(
  row: MemberUnreadRoomInputRow,
  userId: string,
  nowMs: number = Date.now()
): boolean {
  const domain = s(row.chat_domain);
  let contextMeta: CommunityMessengerRoomSummary["contextMeta"];
  if (domain === "trade") {
    const flow = s(row.trade_flow_status);
    const completedAt = s(row.trade_completed_at);
    if (!flow && !completedAt) return false;
    contextMeta = {
      v: 1,
      kind: "trade",
      ...(flow ? { tradeFlowStatus: flow } : {}),
      ...(completedAt ? { completedAt } : {}),
    };
  } else if (domain === "store_order") {
    const uid = userId.trim();
    if (!uid || s(row.order_buyer_user_id) !== uid) return false;
    const orderId = s(row.order_id);
    const orderStatus = s(row.order_status);
    const completedAt = s(row.order_completed_at);
    if (!orderStatus && !completedAt) return false;
    contextMeta = {
      v: 1,
      kind: "delivery",
      ...(orderId ? { storeOrderId: orderId } : {}),
      ...(orderStatus ? { orderStatus } : {}),
      ...(completedAt ? { completedAt, deliveryCompletedAt: completedAt } : {}),
    };
  } else {
    return false;
  }
  const room = { id: s(row.room_id), contextMeta } as CommunityMessengerRoomSummary;
  return !shouldShowCommerceChatInList(room, nowMs);
}

export function memberUnreadRoomInputsToLoaderInput(
  inputRows: readonly MemberUnreadRoomInputRow[],
  options?: { userId?: string; nowMs?: number }
): MemberUnreadRoomInputsAsLoaderInput {
  const uid = options?.userId?.trim() ?? "";
  const nowMs = options?.nowMs ?? Date.now();
  const rows = uid
    ? inputRows.filter((r) => !memberUnreadRoomInputHiddenFromCommerceList(r, uid, nowMs))
    : inputRows;
  const parts = rows.map((r) => ({ room_id: s(r.room_id), unread_count: r.unread_count, left_at: null }));
  const rooms = rows.map((r) => ({
    id: s(r.room_id),
    chat_domain: r.chat_domain,
    deleted_at: r.room_deleted ? "deleted" : null,
    last_message: r.last_message_has_content ? "·" : "",
    domain_identity_key: r.domain_identity_key,
  }));
  const orderBuyerById: Record<string, string> = {};
  const orderStoreById: Record<string, string> = {};
  const storeOwnerById: Record<string, string> = {};
  for (const r of rows) {
    if (!TRADE_STORE_ORDER_CHAT_DOMAINS.has(String(r.chat_domain ?? ""))) continue;
    const orderId = parseOrderId(r.domain_identity_key);
    if (!orderId || orderId !== s(r.order_id)) continue;
    const buyer = s(r.order_buyer_user_id);
    const store = s(r.order_store_id);
    if (!buyer && !store) continue; // 주문 없음 = 기존 조회에서도 키 없음
    orderBuyerById[orderId] = buyer;
    orderStoreById[orderId] = store;
    if (store && s(r.store_owner_user_id)) storeOwnerById[store] = s(r.store_owner_user_id);
  }
  return { loaded: { ok: true, parts, rooms }, orderMaps: { orderBuyerById, orderStoreById, storeOwnerById } };
}

export async function loadMemberUnreadRoomInputs(
  sb: SupabaseClient,
  userId: string
): Promise<MemberUnreadRoomInputRow[] | null> {
  const uid = userId.trim();
  if (!uid) return [];
  const { data, error } = await sb.rpc("get_member_unread_room_inputs", { p_user_id: uid });
  if (error || !Array.isArray(data)) return null;
  return data as MemberUnreadRoomInputRow[];
}

/**
 * 배지 입력 표 읽기 실패 때의 예전 경로 (telRING 배지 감사 마무리 · Owner 「네, 고쳐」 2026-12-04).
 * 이전: 참가자·방을 직접 읽어 판정 함수에 넣어 **목록 숨김 규칙(C안)이 빠졌다** — 거래 완료 7일 초과·주문 대기/취소/환불 방이 배지에 섞임.
 * 지금: 표 함수(`internal` 배지 입력 갱신)와 같은 원장으로 **같은 입력 행**을 만들어 `memberUnreadRoomInputsToLoaderInput` 에 넣는다.
 * - 주문: `store_orders`(구매자·매장·상태) · 완료 시각 = 최신 `store_order_events.order_completed`
 * - 거래: `product_chats` 최신 행(`updated_at` 내림차순)의 `trade_flow_status` · `greatest(seller_completed_at, buyer_confirmed_at)`
 * 참가자·방 읽기 실패면 `{ ok: false, loaded }` — 호출처가 예전처럼 빈 결과로 처리한다.
 * 주문·매장·완료 시각 조회 실패는 경고만 남기고 그 칸을 비운다(예전 경로와 같은 관용).
 */
export async function loadMemberUnreadRoomInputsFromSource(
  sb: SupabaseClient,
  userId: string,
  preloaded?: Promise<UnreadParticipantRoomRows> | UnreadParticipantRoomRows
): Promise<{ ok: true; rows: MemberUnreadRoomInputRow[] } | { ok: false; loaded: UnreadParticipantRoomRows }> {
  const uid = userId.trim();
  const loaded = await (preloaded ?? loadUnreadParticipantRoomRows(sb, uid));
  if (!loaded.ok) return { ok: false, loaded };

  const roomById = new Map<string, (typeof loaded.rooms)[number]>();
  for (const r of loaded.rooms) {
    const id = String(r.id ?? "").trim();
    if (id) roomById.set(id, r);
  }

  const orderIdByRoom = new Map<string, string>();
  const tradeRoomIds: string[] = [];
  for (const [id, r] of roomById) {
    const orderId = parseOrderId(r.domain_identity_key);
    if (orderId) orderIdByRoom.set(id, orderId);
    if (String(r.chat_domain ?? "").trim() === "trade") tradeRoomIds.push(id);
  }
  const orderIds = [...new Set(orderIdByRoom.values())];

  const orders = new Map<string, { buyer: string; store: string; status: string }>();
  const orderCompletedAt = new Map<string, string>();
  const storeOwner = new Map<string, string>();
  const tradeLife = new Map<string, { flow: string; completedAt: string }>();

  const [ordersRes, eventsRes, tradeRes] = await Promise.all([
    orderIds.length
      ? sb.from("store_orders").select("id, buyer_user_id, store_id, order_status").in("id", orderIds)
      : null,
    orderIds.length
      ? sb
          .from("store_order_events")
          .select("order_id, created_at")
          .eq("event_type", "order_completed")
          .in("order_id", orderIds)
      : null,
    tradeRoomIds.length
      ? sb
          .from("product_chats")
          .select("community_messenger_room_id, trade_flow_status, seller_completed_at, buyer_confirmed_at, updated_at")
          .in("community_messenger_room_id", tradeRoomIds)
      : null,
  ]);

  if (ordersRes?.error) console.warn("[loadMemberUnreadRoomInputsFromSource] orders", ordersRes.error.message);
  for (const o of ordersRes?.data ?? []) {
    const id = s(o.id);
    if (id) orders.set(id, { buyer: s(o.buyer_user_id), store: s(o.store_id), status: s(o.order_status) });
  }
  if (eventsRes?.error) console.warn("[loadMemberUnreadRoomInputsFromSource] order events", eventsRes.error.message);
  for (const e of eventsRes?.data ?? []) {
    const id = s(e.order_id);
    const at = s(e.created_at);
    if (!id || !at) continue;
    const prev = orderCompletedAt.get(id);
    if (!prev || Date.parse(at) > Date.parse(prev)) orderCompletedAt.set(id, at);
  }
  if (tradeRes?.error) console.warn("[loadMemberUnreadRoomInputsFromSource] product_chats", tradeRes.error.message);
  const tradeUpdated = new Map<string, number>();
  for (const pc of tradeRes?.data ?? []) {
    const roomId = s(pc.community_messenger_room_id);
    if (!roomId) continue;
    // 표 함수와 같이 updated_at 최신 1행 (null 은 가장 뒤)
    const updated = Date.parse(s(pc.updated_at));
    const rank = Number.isFinite(updated) ? updated : Number.NEGATIVE_INFINITY;
    const prevRank = tradeUpdated.get(roomId);
    if (prevRank !== undefined && prevRank >= rank) continue;
    tradeUpdated.set(roomId, rank);
    const done = [s(pc.seller_completed_at), s(pc.buyer_confirmed_at)].filter(Boolean);
    const completedAt = done.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? "";
    tradeLife.set(roomId, { flow: s(pc.trade_flow_status), completedAt });
  }

  const storeIds = [...new Set([...orders.values()].map((o) => o.store).filter(Boolean))];
  if (storeIds.length) {
    const { data, error } = await sb.from("stores").select("id, owner_user_id").in("id", storeIds);
    if (error) console.warn("[loadMemberUnreadRoomInputsFromSource] stores", error.message);
    for (const st of data ?? []) {
      const id = s(st.id);
      if (id) storeOwner.set(id, s(st.owner_user_id));
    }
  }

  const rows: MemberUnreadRoomInputRow[] = [];
  for (const p of loaded.parts) {
    const roomId = String(p.room_id ?? "").trim();
    const room = roomById.get(roomId);
    if (!roomId || !room) continue;
    const orderId = orderIdByRoom.get(roomId) ?? null;
    const order = orderId ? orders.get(orderId) : undefined;
    const life = tradeLife.get(roomId);
    const domain = String(room.chat_domain ?? "").trim() || null;
    rows.push({
      user_id: uid,
      room_id: roomId,
      unread_count: Math.max(0, Math.floor(Number(p.unread_count) || 0)),
      chat_domain: domain,
      domain_identity_key: room.domain_identity_key == null ? null : String(room.domain_identity_key),
      room_deleted: room.deleted_at != null && String(room.deleted_at).trim() !== "",
      last_message_has_content: room.last_message === undefined || Boolean(String(room.last_message ?? "").trim()),
      order_id: orderId,
      order_buyer_user_id: order?.buyer || null,
      order_store_id: order?.store || null,
      store_owner_user_id: order?.store ? storeOwner.get(order.store) || null : null,
      order_status: order?.status || null,
      order_completed_at: orderId ? orderCompletedAt.get(orderId) ?? null : null,
      trade_flow_status: domain === "trade" ? life?.flow || null : null,
      trade_completed_at: domain === "trade" ? life?.completedAt || null : null,
    });
  }
  return { ok: true, rows };
}

/** 비교용 정규화 — 방 ID 목록은 정렬, 지도는 키 정렬 */
export function stableFactsKey(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${[...value].map(stableFactsKey).sort().join(",")}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableFactsKey(o[k])}`)
    .join(",")}}`;
}
