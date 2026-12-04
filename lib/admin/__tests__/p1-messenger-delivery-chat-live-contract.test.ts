import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import { adminMenu } from "@/components/admin/admin-menu";
import { memberOrderRoomAdminHref } from "@/lib/admin-users/member-deep-links";
import { storeOrderRoomIdentity } from "@/lib/chat-domain/room-identity";
import { ADMIN_CM_DOMAIN_LIST_DOMAINS } from "@/lib/admin-community-messenger/service";

const ROOT = path.resolve(__dirname, "../../..");

function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), "utf8");
}

describe("P1-1 Messenger HOLLOW + Delivery order-chat LIVE", () => {
  it("general page → 채팅방 목록 한 주소 (telRING SSOT 2026-12-02), list maps general → general_direct", () => {
    const src = read("app/admin/chats/general/page.tsx");
    expect(src).toContain('chatRoomTypeListHref("general_direct"');
    const list = read("components/admin/chats/AdminMessengerDomainRoomList.tsx");
    expect(list).toMatch(/general:\s*"general_direct"/);
    expect(list).toMatch(/group:\s*"group"/);
    expect(list).toMatch(/store_order:\s*"store_order"/);
    // C-11: server-paged list (`?type=…&cursor=`) via the same rooms API.
    expect(list).toContain("/api/admin/community-messenger/rooms");
    expect(list).toContain("buildAdminChatRoomListApiSearch");
    expect(list).not.toContain("data-admin-surface=\"hollow\"");
  });

  it("group page → 채팅방 목록 한 주소 (not AdminChatListPage hollow)", () => {
    const src = read("app/admin/chats/group/page.tsx");
    expect(src).toContain('chatRoomTypeListHref("group"');
    expect(src).not.toContain("AdminChatListPage");
  });

  it("community → general and business → order-chats are redirect aliases", () => {
    // 어드민 감사 9단계 L6: 이동만 하던 두 화면은 next.config 이동 표(config/admin-legacy-redirects.json) 한 곳
    expect(existsSync(path.join(ROOT, "app/admin/chats/community/page.tsx"))).toBe(false);
    expect(existsSync(path.join(ROOT, "app/admin/chats/business/page.tsx"))).toBe(false);
    const legacy = JSON.parse(read("config/admin-legacy-redirects.json")) as Array<{ source: string; destination: string }>;
    // community → general(→ 채팅방 목록 일반) 두 번 넘기던 것을 한 번에
    expect(legacy.find((r) => r.source === "/admin/chats/community")?.destination).toBe("/admin/chats?type=general_direct");
    // 어드민 감사 4단계 G9: 주문 채팅 목록 하나 (`/admin/chats?type=store_order`)
    expect(legacy.find((r) => r.source === "/admin/chats/business")?.destination).toBe("/admin/chats?type=store_order");
  });

  it("order chat page is LIVE lookup-only (no ensure)", () => {
    // 어드민 감사 9단계 L4: 옛 주문 채팅 목록 부품(AdminOrderChatList)·목록 API 삭제 — 목록은 채팅방 목록 배달 주문 거름 한 곳
    expect(existsSync(path.join(ROOT, "components/admin/delivery-orders/AdminOrderChatList.tsx"))).toBe(false);
    expect(existsSync(path.join(ROOT, "app/api/admin/order-chats/route.ts"))).toBe(false);
    const page = read("app/admin/stores/orders/[orderId]/chat/page.tsx");
    expect(page).toContain("lookupAdminStoreOrderMessengerRoomId");
    expect(page).not.toContain("ensureStoreOrderMessengerRoom");
    expect(page).not.toContain("AdminDeliveryOrderChatDbClient");
  });

  it("store_order identity key is store_order:{orderId}", () => {
    expect(storeOrderRoomIdentity("abc-123").identityKey).toBe("store_order:abc-123");
    // 마무리 R1: 옛 목록 함수 삭제 — 주문 한 건 방 조회는 주문 FK(community_messenger_room_id) → 주문 키 조회만
    const service = read("lib/admin-delivery-orders/list-admin-store-order-chats.ts");
    expect(service).toContain("community_messenger_room_id");
    expect(service).toContain("lookupStoreOrderMessengerRoomReadOnly");
    expect(service).not.toContain("ensureStoreOrderMessengerRoom");
  });

  it("CM domain list API allows only general_direct|group|store_order", () => {
    expect([...ADMIN_CM_DOMAIN_LIST_DOMAINS]).toEqual([
      "general_direct",
      "group",
      "store_order",
    ]);
    // 어드민 감사 9단계 L1: 옛 `?domain=` 경로는 route 에서 삭제(400) — 부르는 화면 0곳.
    // service.ts 의 옛 함수는 통화 파일이라(통화 변경 규정) 그대로 둔다.
    const route = read("app/api/admin/community-messenger/rooms/route.ts");
    expect(route).not.toContain("isAdminCmDomainListDomain");
    expect(route).not.toContain("listAdminCommunityMessengerRoomsByDomain");
    const service = read("lib/admin-community-messenger/service.ts");
    expect(service).toContain("chat_domain, domain_identity_key");
    expect(service).toContain('.eq("chat_domain", domain)');
    const fnStart = service.indexOf("export async function listAdminCommunityMessengerRoomsByDomain");
    expect(fnStart).toBeGreaterThan(-1);
    const fnBody = service.slice(fnStart, fnStart + 2500);
    expect(fnBody).not.toMatch(/from\(["']community_messenger_messages["']\)/);
  });

  it("menu IA: general + group done; business alias on delivery-order-chats", () => {
    const general = findAdminMenuByKey(adminMenu, "chat-general");
    expect(general?.path).toBe("/admin/chats?type=general_direct");
    // 마무리 R1: `/admin/chats/community` 는 next.config 가 넘기는 옛 주소라 강조 주소에서 뺌
    expect(general?.matchPaths).toEqual(["/admin/chats/general"]);
    expect(general?.status).toBe("done");
    const group = findAdminMenuByKey(adminMenu, "chat-group");
    expect(group?.path).toBe("/admin/chats?type=group");
    expect(group?.status).toBe("done");
    expect(findAdminMenuByKey(adminMenu, "chat-community")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "chat-business")).toBeUndefined();
    // 어드민 감사 4단계 G9: 주문 채팅 = 채팅방 목록 배달 주문 거름 한 곳 (옛 주소는 이동 · 강조는 matchPaths)
    const orderChats = findAdminMenuByKey(adminMenu, "delivery-order-chats");
    expect(orderChats?.path).toBe("/admin/chats?type=store_order");
    // 마무리 R1: `/admin/chats/business` 는 next.config 가 넘기는 옛 주소라 강조 주소에서 뺌 (`/admin/order-chats` 는 page 이동이라 유지)
    expect(orderChats?.matchPaths).toEqual(["/admin/order-chats", "/admin/order-chats?from=messenger"]);
    expect(orderChats?.status).toBe("done");
    expect(memberOrderRoomAdminHref()).toBe("/admin/chats?type=store_order");
  });

  it("Trade prefer product_chats unchanged; status selectNoVis preserved", () => {
    const tradeList = read("components/admin/chats/AdminChatListPage.tsx");
    expect(tradeList).toContain('s === "product_chats" ? 2 : 1');
    const status = read("app/api/admin/posts/[postId]/status/route.ts");
    // 거래 Admin 설계 v2 §F-1-1: selectNoVis 제거 — SELECT 는 여전히 posts.visibility 를 묻지 않는다.
    expect(status).not.toMatch(/\.select\(\s*["'`][^"'`]*visibility/);
  });

  it("general and group pages exist", () => {
    expect(existsSync(path.join(ROOT, "app/admin/chats/general/page.tsx"))).toBe(true);
    expect(existsSync(path.join(ROOT, "app/admin/chats/group/page.tsx"))).toBe(true);
  });
});
