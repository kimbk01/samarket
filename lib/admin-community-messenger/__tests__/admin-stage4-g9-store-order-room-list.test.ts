/**
 * 어드민 감사 4단계 G9 — 주문 채팅 목록 하나 (가짜 DB).
 * 배달 주문 거름(`type=store_order`) = chat_domain store_order 방 + 옛 direct 주문 방(direct_key 주문 키),
 * 검색 = 주문번호·매장명도 찾음 (예전 `/admin/order-chats` RPC 범위). 다른 거름은 그대로 `chat_domain` 같음.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { method: string; args: unknown[] };
type TableResult = { data: unknown; error: null; count?: number | null };

const calls = new Map<string, Call[][]>();
const results = new Map<string, TableResult>();
const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
let rpcResult: { data: unknown; error: null | { message: string } } = { data: { rows: [], total: 0 }, error: null };

function builder(table: string) {
  const log: Call[] = [];
  const list = calls.get(table) ?? [];
  list.push(log);
  calls.set(table, list);
  const proxy: unknown = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "then") {
          const r = results.get(table) ?? { data: [], error: null, count: null };
          return (resolve: (v: unknown) => void) => resolve(r);
        }
        return (...args: unknown[]) => {
          log.push({ method: prop, args });
          return proxy;
        };
      },
    }
  );
  return proxy;
}

vi.mock("@/lib/chat/supabase-server", () => ({
  getSupabaseServer: () => ({
    from: (table: string) => builder(table),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return rpcResult;
    },
  }),
}));

import { parseAdminChatRoomListQuery } from "@/lib/admin/chat-admin/admin-chat-list-url-state";
import {
  ADMIN_STORE_ORDER_ROOM_DOMAIN_FILTER,
  listAdminChatRoomsPaged,
} from "@/lib/admin-community-messenger/list-admin-rooms-paged";

const ORDER = "11111111-1111-4111-8111-111111111111";
const LEGACY_ROOM = "22222222-2222-4222-8222-222222222222";

const argsOf = (log: Call[], m: string) => log.filter((c) => c.method === m).map((c) => c.args);
/** 방 목록 본 조회 = `count` 를 쓰는 첫 community_messenger_rooms 조회 */
function mainRoomQuery(): Call[] {
  const all = calls.get("community_messenger_rooms") ?? [];
  return all.find((log) => log.some((c) => c.method === "range")) ?? [];
}

beforeEach(() => {
  calls.clear();
  results.clear();
  rpcCalls.length = 0;
  rpcResult = { data: { rows: [], total: 0 }, error: null };
});

describe("G9 배달 주문 거름 = 주문 채팅 목록 하나", () => {
  it("옛 direct 주문 방(store_order·trade_order 키)도 넣는다 — chat_domain 같음 거름을 쓰지 않는다", async () => {
    await listAdminChatRoomsPaged(parseAdminChatRoomListQuery(new URLSearchParams("type=store_order")), 20, { offset: 0 });
    const q = mainRoomQuery();
    expect(argsOf(q, "eq").some((a) => a[0] === "chat_domain")).toBe(false);
    expect(argsOf(q, "or")).toEqual([[ADMIN_STORE_ORDER_ROOM_DOMAIN_FILTER]]);
    expect(ADMIN_STORE_ORDER_ROOM_DOMAIN_FILTER).toContain("chat_domain.eq.store_order");
    expect(ADMIN_STORE_ORDER_ROOM_DOMAIN_FILTER).toContain("direct_key.like.store_order:*");
    expect(ADMIN_STORE_ORDER_ROOM_DOMAIN_FILTER).toContain("direct_key.like.trade_order:*");
  });

  it("다른 거름(그룹)은 그대로 chat_domain 같음", async () => {
    await listAdminChatRoomsPaged(parseAdminChatRoomListQuery(new URLSearchParams("type=group")), 20, { offset: 0 });
    const q = mainRoomQuery();
    expect(argsOf(q, "eq")).toContainEqual(["chat_domain", "group"]);
    expect(argsOf(q, "or")).toEqual([]);
  });

  it("검색 = 운영 주문 채팅 검색 함수(주문번호·주문 ID 일부·매장명·고객) 결과 방을 넣고, 거름과 하나의 or 묶음으로 보낸다", async () => {
    rpcResult = { data: { rows: [{ order_id: ORDER, room_id: LEGACY_ROOM }], total: 1 }, error: null };
    results.set("profiles", { data: [], error: null });
    const page = await listAdminChatRoomsPaged(
      parseAdminChatRoomListQuery(new URLSearchParams("type=store_order&q=1111-41")),
      20,
      { offset: 0 }
    );
    expect(rpcCalls).toEqual([
      { fn: "admin_store_order_chats_page", args: { p_q: "1111-41", p_limit: 100, p_offset: 0 } },
    ]);
    // 매장 20곳·주문 100건으로 자르던 직접 조회는 없다
    expect(calls.get("stores")).toBeUndefined();
    expect(calls.get("store_orders")?.some((log) => argsOf(log, "ilike").length > 0) ?? false).toBe(false);
    const ors = argsOf(mainRoomQuery(), "or");
    expect(ors).toHaveLength(1);
    expect(String(ors[0]![0])).toBe(
      `and(or(${ADMIN_STORE_ORDER_ROOM_DOMAIN_FILTER}),or(title.ilike.*1111-41*,id.in.(${LEGACY_ROOM})))`
    );
    expect(page.partial).toBe(false);
  });

  it("검색 결과가 상한(100건)을 넘으면 「결과 일부」 — 빠진 것을 숨기지 않는다", async () => {
    rpcResult = { data: { rows: [{ order_id: ORDER, room_id: LEGACY_ROOM }], total: 250 }, error: null };
    results.set("profiles", { data: [], error: null });
    const page = await listAdminChatRoomsPaged(
      parseAdminChatRoomListQuery(new URLSearchParams("type=store_order&q=가게")),
      20,
      { offset: 0 }
    );
    expect(page.partial).toBe(true);
    const ui = readFileSync(join(process.cwd(), "components/admin/chats/AdminMessengerDomainRoomList.tsx"), "utf8");
    expect(ui).toContain("data-admin-chat-rooms-partial");
    expect(ui).toContain("admin_chat_rooms_search_partial");
  });

  it("옛 direct 주문 방도 주문(번호·매장)으로 연결된다 — 주문 채팅 보기로 열린다", async () => {
    results.set("community_messenger_rooms", {
      data: [
        {
          id: LEGACY_ROOM,
          chat_domain: "general_direct",
          room_type: "direct",
          room_status: "active",
          is_readonly: false,
          title: "",
          direct_key: `trade_order:${ORDER}`,
          domain_identity_key: null,
          last_message: "배달 언제 와요?",
          last_message_at: "2026-10-20T00:00:00Z",
          created_at: "2026-10-01T00:00:00Z",
        },
      ],
      error: null,
      count: 1,
    });
    results.set("store_orders", {
      data: [{ id: ORDER, order_no: "ORD-77", store_id: "s1", order_status: "delivered", community_messenger_room_id: null }],
      error: null,
    });
    results.set("stores", { data: [{ id: "s1", store_name: "가게" }], error: null });
    const page = await listAdminChatRoomsPaged(
      parseAdminChatRoomListQuery(new URLSearchParams("type=store_order")),
      20,
      { offset: 0 }
    );
    expect(page.rows[0]?.linked).toEqual({
      kind: "store_order",
      orderId: ORDER,
      orderNo: "ORD-77",
      storeName: "가게",
      orderStatus: "delivered",
    });
    // 재감사 4: 주문 방은 마지막 메시지 내용도 (예전 주문 채팅 목록과 같은 수준 · 같은 방 조회의 칸)
    expect(page.rows[0]?.lastMessage).toBe("배달 언제 와요?");
  });

  it("주문이 연결되지 않은 방은 마지막 메시지 내용을 주지 않는다 (고스트 규칙 그대로)", async () => {
    results.set("community_messenger_rooms", {
      data: [
        {
          id: LEGACY_ROOM,
          chat_domain: "general_direct",
          room_type: "direct",
          room_status: "active",
          title: "",
          direct_key: "u1:u2",
          last_message: "사적인 내용",
          last_message_at: "2026-10-20T00:00:00Z",
          created_at: "2026-10-01T00:00:00Z",
        },
      ],
      error: null,
      count: 1,
    });
    const page = await listAdminChatRoomsPaged(parseAdminChatRoomListQuery(new URLSearchParams("type=all")), 20, { offset: 0 });
    expect(page.rows[0]?.lastMessage).toBe("");
    // 방 목록 본 조회 1회에서 칸만 늘린다
    expect(String(argsOf(mainRoomQuery(), "select")[0]![0])).toContain("last_message,");
  });
});
