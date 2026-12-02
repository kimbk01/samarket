/**
 * telRING 채팅 이용 제한 (Owner 2026-12-02 · 설계 §5) — 앱 전송 서버 검사가 실제로 막는지 (실패 재현).
 * 일반 1:1 · 그룹 · 거래 방 = `chat_restricted`, 배달 주문 방 = 막지 않음, 제한 없음 = 통과.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/community-messenger/group/group-active-membership-gate", () => ({
  assertActiveGroupMembershipIfGroup: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/community-messenger/direct-room-communication-gate", () => ({
  assertDirectRoomCommunicationNotBlocked: vi.fn(async () => ({ ok: true, readmitPeerUserId: null })),
}));
vi.mock("@/lib/trade/trade-activity-restriction-core", () => ({
  loadActiveTradeRestriction: vi.fn(async () => null),
}));

import { assertMessengerRoomSendAllowed } from "@/lib/community-messenger/server/assert-messenger-room-send-allowed";

type Fixture = {
  room: Record<string, unknown>;
  pc: Record<string, unknown> | null;
  order: Record<string, unknown> | null;
  bans: Array<{ id: string; end_at: string | null }>;
};
let fx: Fixture;

function chain(data: () => unknown) {
  const b: Record<string, unknown> = {};
  for (const k of ["select", "eq", "or", "in", "is", "not", "order", "limit", "gt", "lte"]) b[k] = () => b;
  b.maybeSingle = async () => ({ data: data(), error: null });
  b.then = (res: (v: { data: unknown; error: null }) => unknown, rej?: (e: unknown) => unknown) =>
    Promise.resolve({ data: data(), error: null }).then(res, rej);
  return b;
}

const sb = {
  from: vi.fn((table: string) => {
    if (table === "community_messenger_rooms") return chain(() => fx.room);
    if (table === "community_messenger_participants") return chain(() => ({ left_at: null }));
    if (table === "product_chats") return chain(() => fx.pc);
    if (table === "store_orders") return chain(() => fx.order);
    if (table === "sanctions") return chain(() => fx.bans);
    return chain(() => null);
  }),
};

const room = (chatDomain: string, roomType: string) => ({
  id: "r1",
  room_type: roomType,
  room_status: "active",
  is_readonly: false,
  deleted_at: null,
  chat_domain: chatDomain,
  direct_key: roomType === "direct" ? "a:b" : null,
  domain_identity_key: null,
  domain_identity: null,
});
const BAN = [{ id: "s1", end_at: null }];

describe("telRING 채팅 이용 제한 — 전송 서버 검사", () => {
  beforeEach(() => {
    fx = { room: room("general_direct", "direct"), pc: null, order: null, bans: [] };
  });

  it("제한 없음 = 일반 1:1 전송 통과", async () => {
    const r = await assertMessengerRoomSendAllowed({ supabase: sb as never, userId: "u1", roomId: "r1" });
    expect(r.ok).toBe(true);
  });

  it("제한 중 = 일반 1:1 전송 거부 (chat_restricted)", async () => {
    fx.bans = BAN;
    const r = await assertMessengerRoomSendAllowed({ supabase: sb as never, userId: "u1", roomId: "r1" });
    expect(r).toEqual({ ok: false, error: "chat_restricted" });
  });

  it("제한 중 = 그룹 전송 거부", async () => {
    fx.room = room("group", "private_group");
    fx.bans = BAN;
    const r = await assertMessengerRoomSendAllowed({ supabase: sb as never, userId: "u1", roomId: "r1" });
    expect(r).toEqual({ ok: false, error: "chat_restricted" });
  });

  it("제한 중 = 거래 방 전송 거부", async () => {
    fx.room = room("trade", "direct");
    fx.pc = { seller_id: "s", buyer_id: "u1", trade_flow_status: "chatting", chat_mode: "open", seller_left_at: null, buyer_left_at: null };
    fx.bans = BAN;
    const r = await assertMessengerRoomSendAllowed({ supabase: sb as never, userId: "u1", roomId: "r1" });
    expect(r).toEqual({ ok: false, error: "chat_restricted" });
  });

  it("제한 중이어도 배달 주문 방은 전송 통과 (주문 연락 유지)", async () => {
    fx.room = room("store_order", "direct");
    fx.order = { order_status: "accepted" };
    fx.bans = BAN;
    const r = await assertMessengerRoomSendAllowed({ supabase: sb as never, userId: "u1", roomId: "r1" });
    expect(r.ok).toBe(true);
  });

  it("삭제된 방은 제한보다 먼저 room_deleted", async () => {
    fx.room = { ...room("group", "private_group"), deleted_at: "2026-11-13T05:14:27Z" };
    fx.bans = BAN;
    const r = await assertMessengerRoomSendAllowed({ supabase: sb as never, userId: "u1", roomId: "r1" });
    expect(r).toEqual({ ok: false, error: "room_deleted" });
  });
});
