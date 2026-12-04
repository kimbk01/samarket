import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { partitionTradeStoreOrderUnreadRoomFactsFromParticipants } from "@/lib/notifications/load-trade-store-order-unread-room-facts-from-participants";
import {
  memberUnreadRoomInputHiddenFromCommerceList,
  memberUnreadRoomInputsToLoaderInput,
  type MemberUnreadRoomInputRow,
} from "@/lib/notifications/member-unread-room-inputs";

/**
 * telRING 배지 감사 (2026-12-04) C안 — 배지 = 목록 같은 규칙.
 * 실패 재현: zxzx33 운영 행(구매확정 06-17, 안 읽음 4)은 목록에서 숨는데 배지가 셌다.
 */
const U = "11111111-1111-1111-1111-111111111111";
const NOW = Date.parse("2026-12-04T11:00:00Z");
const row = (p: Partial<MemberUnreadRoomInputRow>): MemberUnreadRoomInputRow => ({
  user_id: U,
  room_id: "r",
  unread_count: 1,
  chat_domain: "trade",
  domain_identity_key: null,
  room_deleted: false,
  last_message_has_content: true,
  order_id: null,
  order_buyer_user_id: null,
  order_store_id: null,
  store_owner_user_id: null,
  ...p,
});

const so = (id: string, p: Partial<MemberUnreadRoomInputRow>) =>
  row({
    room_id: id,
    chat_domain: "store_order",
    domain_identity_key: `store_order:${id}`,
    order_id: id,
    order_buyer_user_id: U,
    order_store_id: "s1",
    store_owner_user_id: "owner",
    ...p,
  });

function tradeAndBuyerCount(rows: MemberUnreadRoomInputRow[]) {
  const { loaded, orderMaps } = memberUnreadRoomInputsToLoaderInput(rows, { userId: U, nowMs: NOW });
  const facts = partitionTradeStoreOrderUnreadRoomFactsFromParticipants({
    userId: U,
    parts: loaded.ok ? loaded.parts : [],
    rooms: loaded.ok ? loaded.rooms : [],
    ...orderMaps,
  });
  return { trade: facts.tradeUnreadRoomIds, buyer: facts.customerOrderUnreadRoomIds, owner: facts.ownerOrderUnreadRoomIds };
}

describe("배지 = 목록 같은 규칙 (거래)", () => {
  it("구매확정 후 7일이 지난 거래방은 배지에서 빠진다 (zxzx33 운영 행)", () => {
    const r = row({ room_id: "t-old", trade_flow_status: "buyer_confirmed", trade_completed_at: "2026-06-17T12:54:30.246Z", unread_count: 4 });
    expect(memberUnreadRoomInputHiddenFromCommerceList(r, U, NOW)).toBe(true);
    expect(tradeAndBuyerCount([r]).trade).toEqual([]);
  });

  it("완료 7일 안·대화 중·완료 시각 없는 보관 상태는 목록에 보이므로 배지에 남는다", () => {
    const rows = [
      row({ room_id: "t-recent", trade_flow_status: "review_completed", trade_completed_at: "2026-12-01T00:00:00Z" }),
      row({ room_id: "t-chat", trade_flow_status: "chatting" }),
      row({ room_id: "t-arch", trade_flow_status: "archived" }),
      row({ room_id: "t-none" }),
    ];
    expect(tradeAndBuyerCount(rows).trade).toEqual(["t-arch", "t-chat", "t-none", "t-recent"]);
  });
});

describe("배지 = 목록 같은 규칙 (내 주문)", () => {
  it("대기·취소·환불·완료 7일 초과 주문 방은 빠지고, 진행 중·완료 7일 안은 남는다", () => {
    const rows = [
      so("o-pending", { order_status: "pending" }),
      so("o-cancel", { order_status: "cancelled" }),
      so("o-refund", { order_status: "refunded" }),
      so("o-done-old", { order_status: "completed", order_completed_at: "2026-11-01T00:00:00Z" }),
      so("o-done-new", { order_status: "completed", order_completed_at: "2026-12-02T00:00:00Z" }),
      so("o-accepted", { order_status: "accepted" }),
    ];
    expect(tradeAndBuyerCount(rows).buyer).toEqual(["o-accepted", "o-done-new"]);
  });

  it("매장 주인 쪽 주문 방은 목록 규칙 대상이 아니라 그대로 센다", () => {
    const r = so("o-owner", { order_buyer_user_id: "buyer", store_owner_user_id: U, order_status: "cancelled" });
    expect(memberUnreadRoomInputHiddenFromCommerceList(r, U, NOW)).toBe(false);
    expect(tradeAndBuyerCount([r]).owner).toEqual(["o-owner"]);
  });
});

describe("마이그레이션 계약 (구조 확인)", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase/migrations/20271204160000_member_unread_inputs_commerce_lifecycle.sql"),
    "utf8"
  );
  it("주문 삭제 시 주문 채팅방을 소프트 삭제하고, 주문·거래 원장 변경을 입력 표가 따라간다", () => {
    expect(sql).toMatch(/after delete on public\.store_orders/);
    expect(sql).toMatch(/set deleted_at = now\(\)[\s\S]*'store_order:' \|\| old\.id::text/);
    expect(sql).toMatch(/after update of buyer_user_id, store_id, order_status, completed_at on public\.store_orders/);
    expect(sql).toMatch(/after update of trade_flow_status, seller_completed_at, buyer_confirmed_at, community_messenger_room_id on public\.product_chats/);
    expect(sql).toMatch(/after delete on public\.stores/);
    expect(sql).toMatch(/member_unread_room_inputs_drift\(\)/);
  });
});
