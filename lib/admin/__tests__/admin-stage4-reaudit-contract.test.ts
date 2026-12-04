/**
 * 어드민 감사 4단계 독립 재감사 정정 계약 (2026-12-03).
 * 1 링크(없어진 프로모션 탭) · 2 문구(「플랫폼 운영」 안내) · 3 강조(telRING 진입 → 배달·매장 › 주문 채팅) ·
 * 4 표시(주문 상태·마지막 메시지) · 6 권한(배달 주문 방 = business 도 화면 열림, 판정은 서버 방 도메인).
 * 5 검색은 `lib/admin-community-messenger/__tests__/admin-stage4-g9-store-order-room-list.test.ts`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import "@/lib/i18n/admin-catalog";
import { adminMenu, collectAdminMenuPathEntries } from "@/components/admin/admin-menu";
import { resolveActiveWorkspace } from "@/lib/admin/admin-workspace-routing";
import { PROMOTION_WORKSPACE_HREF } from "@/lib/admin/promotion-ownership-visibility";
import { canAccessAdminRoute, type AdminRouteAccessActor } from "@/lib/admin/access/admin-route-access";
import { chatRoomAdminPermissionKeys } from "@/lib/admin/chat-admin/chat-content-access-policy";
import { MESSAGES } from "@/lib/i18n/messages";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("재감사 1 — 없어진 프로모션 탭으로 가는 링크", () => {
  it("이벤트·인트로 안내 링크 = 광고·이벤트 › 이벤트 메뉴 주소", () => {
    const events = collectAdminMenuPathEntries(adminMenu).find((e) => e.key === "promotion-events");
    expect(PROMOTION_WORKSPACE_HREF).toBe(events?.path);
    expect(resolveActiveWorkspace(PROMOTION_WORKSPACE_HREF, "master").id).toBe("ads");
  });
});

describe("재감사 2 — 없어진 「플랫폼 운영」 탭을 안내하는 문구", () => {
  const ko = MESSAGES.ko as Record<string, string>;
  const en = MESSAGES.en as Record<string, string>;
  it("이벤트 안내 문구 = 광고·이벤트 › 이벤트 (ko·en)", () => {
    // 어드민 감사 9단계 L4: admin_ads_manage_paid_ads_ad_placement·admin_ads_platform_operations 는 쓰던 부품이 지워져 카탈로그에서 뺌
    for (const k of ["admin_notif_s1_no_events"]) {
      expect({ k, v: ko[k]?.includes("광고·이벤트 › 이벤트") }).toEqual({ k, v: true });
      expect({ k, v: en[k]?.includes("Ads & events › Events") }).toEqual({ k, v: true });
    }
  });

  it("어드민 화면에 쓰이는 문구 중 없어진 탭(플랫폼 운영 › … · 「플랫폼 운영」에서)을 가리키는 것이 없다", () => {
    const bad = Object.entries(ko)
      .filter(([, v]) => typeof v === "string" && /플랫폼 운영 ›|「플랫폼 운영」에서|프로모션 탭/.test(v))
      .map(([k]) => k);
    expect(bad).toEqual([]);
    const badEn = Object.entries(en)
      .filter(([, v]) => typeof v === "string" && /under Platform ops|Platform operations ›|Promotion tab/.test(v))
      .map(([k]) => k);
    expect(badEn).toEqual([]);
  });
});

describe("재감사 3 — telRING 「배달 주문」 칸에서 들어오면 배달·매장 › 주문 채팅 강조", () => {
  it("telRING 을 기억하고 있어도 더 정확히 맞는 원래 메뉴(배달·매장)가 이긴다", () => {
    expect(resolveActiveWorkspace("/admin/chats?type=store_order", "master", adminMenu, "messenger").id).toBe("delivery");
    expect(resolveActiveWorkspace("/admin/chats?type=store_order&q=a&page=2", "master", adminMenu, "messenger").id).toBe(
      "delivery"
    );
  });

  it("배달·매장 주문 채팅 목록에서 방 상세로 들어가도 배달·매장 유지 · telRING 에서 들어가면 telRING 유지", () => {
    expect(resolveActiveWorkspace("/admin/chats/messenger/abc", "master", adminMenu, "delivery").id).toBe("delivery");
    expect(resolveActiveWorkspace("/admin/chats/messenger/abc", "master", adminMenu, "messenger").id).toBe("messenger");
    expect(resolveActiveWorkspace("/admin/chats?type=group", "master", adminMenu, "delivery").id).toBe("messenger");
  });

  it("telRING 대시보드 링크는 그 주소 그대로 (별칭 메뉴 0)", () => {
    expect(read("lib/admin/domain-dashboard/load-messenger-domain-dashboard.ts")).toContain(
      'href: CHAT_ROOM_LIST_BASE.store_order'
    );
  });
});

describe("재감사 4 — 주문 채팅 목록 표시 (주문 상태 · 마지막 메시지)", () => {
  it("행에 주문 상태(기존 주문 상태 키)와 마지막 메시지를 그린다", () => {
    const list = read("components/admin/chats/AdminMessengerDomainRoomList.tsx");
    expect(list).toContain("ADMIN_STORE_ORDER_STATUS_LABEL_KEYS");
    expect(list).toContain("data-admin-chat-room-order-status");
    expect(list).toContain("data-admin-chat-room-last-message");
    expect(list).toContain("room.lastMessage");
  });
});

describe("재감사 6 — 배달 주문 방 = business 권한으로도 열림 (판정은 서버 방 도메인)", () => {
  const business: AdminRouteAccessActor = { role: "admin", permissions: ["business"] };
  const chats: AdminRouteAccessActor = { role: "admin", permissions: ["chats"] };
  const none: AdminRouteAccessActor = { role: "admin", permissions: ["support"] };
  it("방 상세 화면 틀은 chats 또는 business — 다른 채팅 화면은 그대로 chats", () => {
    expect(canAccessAdminRoute("/admin/chats/messenger/abc", business)).toBe(true);
    expect(canAccessAdminRoute("/admin/chats/messenger/abc", chats)).toBe(true);
    expect(canAccessAdminRoute("/admin/chats/messenger/abc", none)).toBe(false);
    expect(canAccessAdminRoute("/admin/chats", business)).toBe(false);
    expect(canAccessAdminRoute("/admin/chats?type=group", business)).toBe(false);
    expect(canAccessAdminRoute("/admin/chats/calls", business)).toBe(false);
  });

  it("방 API 는 서버에서 읽은 방 도메인으로 판정 — 배달 주문만 business, 나머지는 chats", () => {
    expect(chatRoomAdminPermissionKeys("store_order")).toEqual(["chats", "business"]);
    expect(chatRoomAdminPermissionKeys("general_direct")).toEqual(["chats"]);
    expect(chatRoomAdminPermissionKeys("group")).toEqual(["chats"]);
    const guards = read("lib/admin/chat-admin/chat-admin-guards.ts");
    expect(guards).toContain('.from("community_messenger_rooms")');
    expect(guards).toContain("resolveCmRoomContentDomain(");
    for (const f of [
      "app/api/admin/community-messenger/rooms/[id]/route.ts",
      "app/api/admin/community-messenger/rooms/[id]/messages/route.ts",
      "app/api/admin/community-messenger/rooms/[id]/action/route.ts",
    ]) {
      expect({ f, guard: read(f).includes("requireChatRoomAdmin(") }).toEqual({ f, guard: true });
    }
  });
});
