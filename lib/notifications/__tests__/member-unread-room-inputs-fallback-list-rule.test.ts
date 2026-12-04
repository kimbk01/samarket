import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { partitionTradeStoreOrderUnreadRoomFactsFromParticipants } from "@/lib/notifications/load-trade-store-order-unread-room-facts-from-participants";
import {
  loadMemberUnreadRoomInputsFromSource,
  memberUnreadRoomInputsToLoaderInput,
} from "@/lib/notifications/member-unread-room-inputs";

/**
 * telRING 배지 감사 마무리 (Owner 「네, 고쳐」 2026-12-04) — 배지 입력 표 읽기 실패 때의 예전 경로.
 * 실패 재현: 예전 경로는 참가자·방만 읽어 판정 → 구매확정 8일 지난 거래방·취소 주문 방이 배지에 남았다.
 * 지금: 원장에서 같은 입력 행을 만들어 목록 숨김 규칙까지 같은 판정.
 */
const U = "11111111-1111-1111-1111-111111111111";
const NOW = Date.parse("2026-12-04T12:00:00Z");

type Tables = Record<string, Record<string, unknown>[]>;

/** 최소 모의 Supabase — select/eq/gt/is/in 만 지원, 지정 표는 오류 반환 */
function mockSb(tables: Tables, failing: Set<string> = new Set()): SupabaseClient {
  return {
    from(table: string) {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        gt: (c: string, v: number) => (filters.push((r) => Number(r[c]) > v), q),
        is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
        in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
          Promise.resolve(
            failing.has(table)
              ? { data: null, error: { message: `${table} down` } }
              : { data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null }
          ).then(res, rej),
      };
      return q;
    },
  } as unknown as SupabaseClient;
}

const base: Tables = {
  community_messenger_participants: [
    { user_id: U, room_id: "t-old", unread_count: 4, left_at: null },
    { user_id: U, room_id: "t-new", unread_count: 1, left_at: null },
    { user_id: U, room_id: "t-chat", unread_count: 2, left_at: null },
    { user_id: U, room_id: "o-cancel", unread_count: 1, left_at: null },
    { user_id: U, room_id: "o-live", unread_count: 1, left_at: null },
    { user_id: U, room_id: "o-done-old", unread_count: 1, left_at: null },
  ],
  community_messenger_rooms: [
    { id: "t-old", chat_domain: "trade", deleted_at: null, last_message: "hi", domain_identity_key: "trade:a" },
    { id: "t-new", chat_domain: "trade", deleted_at: null, last_message: "hi", domain_identity_key: "trade:b" },
    { id: "t-chat", chat_domain: "trade", deleted_at: null, last_message: "hi", domain_identity_key: "trade:c" },
    { id: "o-cancel", chat_domain: "store_order", deleted_at: null, last_message: "hi", domain_identity_key: "store_order:o1" },
    { id: "o-live", chat_domain: "store_order", deleted_at: null, last_message: "hi", domain_identity_key: "store_order:o2" },
    { id: "o-done-old", chat_domain: "store_order", deleted_at: null, last_message: "hi", domain_identity_key: "store_order:o3" },
  ],
  product_chats: [
    // 같은 방 두 행: 최신 updated_at 행(구매확정 8일 전)이 기준
    { community_messenger_room_id: "t-old", trade_flow_status: "chatting", seller_completed_at: null, buyer_confirmed_at: null, updated_at: "2026-11-01T00:00:00Z" },
    { community_messenger_room_id: "t-old", trade_flow_status: "buyer_confirmed", seller_completed_at: "2026-11-25T00:00:00Z", buyer_confirmed_at: "2026-11-26T00:00:00Z", updated_at: "2026-11-26T00:00:00Z" },
    { community_messenger_room_id: "t-new", trade_flow_status: "buyer_confirmed", seller_completed_at: null, buyer_confirmed_at: "2026-12-02T00:00:00Z", updated_at: "2026-12-02T00:00:00Z" },
    { community_messenger_room_id: "t-chat", trade_flow_status: "chatting", seller_completed_at: null, buyer_confirmed_at: null, updated_at: "2026-12-03T00:00:00Z" },
  ],
  store_orders: [
    { id: "o1", buyer_user_id: U, store_id: "s1", order_status: "cancelled" },
    { id: "o2", buyer_user_id: U, store_id: "s1", order_status: "accepted" },
    { id: "o3", buyer_user_id: U, store_id: "s1", order_status: "completed" },
  ],
  store_order_events: [
    { order_id: "o3", event_type: "order_completed", created_at: "2026-11-10T00:00:00Z" },
    { order_id: "o2", event_type: "order_accepted", created_at: "2026-12-03T00:00:00Z" },
  ],
  stores: [{ id: "s1", owner_user_id: "owner" }],
};

async function factsFromFallback(tables: Tables, failing?: Set<string>) {
  const source = await loadMemberUnreadRoomInputsFromSource(mockSb(tables, failing), U);
  if (!source.ok) return null;
  const { loaded, orderMaps } = memberUnreadRoomInputsToLoaderInput(source.rows, { userId: U, nowMs: NOW });
  return partitionTradeStoreOrderUnreadRoomFactsFromParticipants({
    userId: U,
    parts: loaded.ok ? loaded.parts : [],
    rooms: loaded.ok ? loaded.rooms : [],
    ...orderMaps,
  });
}

describe("배지 예전 경로 = 목록 같은 규칙", () => {
  it("구매확정 8일 지난 거래방·취소·완료 7일 초과 주문 방은 빠지고, 보이는 방만 남는다", async () => {
    const f = await factsFromFallback(base);
    expect(f?.tradeUnreadRoomIds).toEqual(["t-chat", "t-new"]);
    expect(f?.customerOrderUnreadRoomIds).toEqual(["o-live"]);
  });

  it("구조 확인: 목록 규칙 없는 판정 함수만으로는 숨김 방이 남는다(예전 경로가 셌던 이유)", () => {
    const old = partitionTradeStoreOrderUnreadRoomFactsFromParticipants({
      userId: U,
      parts: base.community_messenger_participants,
      rooms: base.community_messenger_rooms,
      orderBuyerById: { o1: U, o2: U, o3: U },
      orderStoreById: { o1: "s1", o2: "s1", o3: "s1" },
      storeOwnerById: { s1: "owner" },
    });
    expect(old.tradeUnreadRoomIds).toContain("t-old");
    expect(old.customerOrderUnreadRoomIds).toContain("o-cancel");
  });

  it("완료 시각·거래 상태 조회가 실패하면 그 칸만 비워 보이는 쪽으로 둔다(예전 경로와 같은 관용)", async () => {
    const f = await factsFromFallback(base, new Set(["product_chats", "store_order_events"]));
    expect(f?.tradeUnreadRoomIds).toEqual(["t-chat", "t-new", "t-old"]);
    // 상태(cancelled)는 store_orders 에서 오므로 취소 방은 여전히 빠진다
    expect(f?.customerOrderUnreadRoomIds).toEqual(["o-done-old", "o-live"]);
  });

  it("참가자 읽기 실패면 ok:false 로 실패를 그대로 넘긴다", async () => {
    const r = await loadMemberUnreadRoomInputsFromSource(mockSb(base, new Set(["community_messenger_participants"])), U);
    expect(r.ok).toBe(false);
  });
});
