import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adminMenu } from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

/**
 * Slice 5 → J-AMD-4 — Chat workspace Trade/Order entries are 전체채팅 type filters
 * (no ownership move, no `?from=messenger` duplicate leaves, no developer REFERENCE banners).
 */
describe("Admin Messenger reference presentation contract (J-AMD-4)", () => {
  it("Order chats = 배달·매장 › 주문 채팅 한 곳 (어드민 감사 4단계 G9); trade chats live only under 마켓 › 거래 채팅방 (마켓 v2 M-1)", () => {
    // 어드민 감사 4단계 G9 (2026-12-03): 메신저 「배달 주문」 유형 메뉴 삭제 — 같은 주소의 원래 메뉴 = 배달·매장 › 주문 › 주문 채팅
    expect(findAdminMenuByKey(adminMenu, "delivery-order-chats-messenger")).toBeUndefined();
    const order = findAdminMenuByKey(adminMenu, "delivery-order-chats");
    expect(order?.path).toBe("/admin/chats?type=store_order");
    expect(order?.matchPaths).toContain("/admin/order-chats?from=messenger");
    // 마켓 재감사 v2 M-1 (2026-12-02): 메신저 「마켓」 중복 메뉴 삭제 — 옛 주소는 마켓 「거래 채팅방」 matchPaths
    expect(findAdminMenuByKey(adminMenu, "chat-trade-messenger")).toBeUndefined();
    const trade = findAdminMenuByKey(adminMenu, "chat-trade");
    expect(trade?.path).toBe("/admin/chats/trade");
    expect(trade?.matchPaths).toEqual(
      expect.arrayContaining(["/admin/chats?type=trade", "/admin/chats/trade?from=messenger", "/admin/chats/trade-legacy"])
    );
    const menu = read("components/admin/admin-menu.ts");
    expect(menu).toContain('"delivery-order-chats-messenger": "admin_menu_chat_rooms_store_order"');
  });

  it("Trade list has no developer identity / REFERENCE / HOLLOW banners", () => {
    const page = read("components/admin/chats/AdminChatListPage.tsx");
    expect(page).not.toContain("admin-messenger-trade-reference-banner");
    expect(page).not.toContain("admin-trade-chat-identity-banner");
    expect(page).not.toContain("admin-chat-hollow-banner");
    expect(page).not.toContain("Trade OPS identity");
  });

  it("옛 주문 채팅 허브는 주문 채팅 목록 하나로 이동 (어드민 감사 4단계 G9)", () => {
    const hub = read("app/admin/order-chats/page.tsx");
    expect(hub).not.toContain("admin-messenger-order-reference-banner");
    expect(hub).toContain('adminMenuLegacyRedirectTarget("/admin/order-chats")');
    expect(hub).toContain("redirect(");
  });

  it("Order chat CTA label is not Messenger-ownership wording", () => {
    const list = read("components/admin/delivery-orders/AdminOrderChatList.tsx");
    expect(list).toContain("주문 채팅 열기");
    expect(list).not.toContain("메신저 방 열기");
  });

  it("does not invent Trade/Order room create APIs in Slice 5 surfaces", () => {
    const list = read("components/admin/delivery-orders/AdminOrderChatList.tsx");
    expect(list).not.toMatch(/ensureStoreOrderMessengerRoom|createRoom|POST.*order-chats/);
  });
});
