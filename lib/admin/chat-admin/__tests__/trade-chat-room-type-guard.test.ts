/**
 * 어드민 재감사 v2 §4-4 — 거래 채팅 가드(O-2 · 활성 관리자 전원)는 **거래 방만**.
 * 거래가 아닌 옛 방(community·general_chat)의 숨김·되살림·메모·조치·목록은 chats 키가 있어야 한다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readRepo, stripComments } from "@/lib/admin/__tests__/admin-route-static-scan";

const state = vi.hoisted(() => ({
  permissions: [] as string[],
  legacyRoom: null as { room_type: string } | null,
  cmRoom: null as { id: string; chat_domain: string; room_type: string; direct_key: string | null } | null,
}));

function fakeSb() {
  return {
    from(table: string) {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({
          data: table === "chat_rooms" ? state.legacyRoom : table === "community_messenger_rooms" ? state.cmRoom : null,
          error: null,
        }),
      };
      return chain;
    },
  };
}

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminApiActor: async () => ({
    ok: true,
    actor: { userId: "a1", isSuperAdmin: false, permissions: [...state.permissions], profile: { status: "verified_user" } },
    sb: fakeSb(),
  }),
  requireAdminPermission: async () => ({ ok: false, response: new Response(null, { status: 403 }) }),
}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: async () => undefined }));

import { requireTradeChatRoomAdmin, tradeChatRoomTypeForbidden } from "@/lib/admin/chat-admin/chat-admin-guards";

const ROOM = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  state.permissions = [];
  state.legacyRoom = null;
  state.cmRoom = null;
});

describe("requireTradeChatRoomAdmin — 방 종류 검사", () => {
  it("옛 거래 방(item_trade) = chats 키 없이 통과 (O-2 유지)", async () => {
    state.legacyRoom = { room_type: "item_trade" };
    expect((await requireTradeChatRoomAdmin(ROOM)).ok).toBe(true);
  });

  it.each(["community", "general_chat"])("거래가 아닌 옛 방(%s) = chats 키 없으면 403 · 있으면 통과", async (roomType) => {
    state.legacyRoom = { room_type: roomType };
    const denied = await requireTradeChatRoomAdmin(ROOM);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.response.status).toBe(403);
    state.permissions = ["chats"];
    expect((await requireTradeChatRoomAdmin(ROOM)).ok).toBe(true);
  });

  it("옛 방이 없고 메신저 방이면 방 도메인으로 판정 — 거래 방은 통과", async () => {
    state.cmRoom = { id: ROOM, chat_domain: "trade", room_type: "direct", direct_key: null };
    expect((await requireTradeChatRoomAdmin(ROOM)).ok).toBe(true);
  });

  it("어느 방도 없으면 route 의 404 를 쓰도록 통과", async () => {
    expect((await requireTradeChatRoomAdmin(ROOM)).ok).toBe(true);
  });

  it("목록 방 종류: 없음·item_trade 만 chats 없이 허용", () => {
    const actor = { userId: "a1", isSuperAdmin: false, permissions: [] } as never;
    expect(tradeChatRoomTypeForbidden(actor, null)).toBeNull();
    expect(tradeChatRoomTypeForbidden(actor, "item_trade")).toBeNull();
    expect(tradeChatRoomTypeForbidden(actor, "community")?.status).toBe(403);
    expect(tradeChatRoomTypeForbidden({ ...(actor as object), permissions: ["chats"] } as never, "community")).toBeNull();
  });
});

describe("재발 방지 — 방 하나를 다루는 거래 채팅 route 는 방 종류 가드를 쓴다", () => {
  const ROOM_ROUTES = [
    "app/api/admin/chat/rooms/[id]/messages/bulk-hide/route.ts",
    "app/api/admin/chat/rooms/[id]/messages/bulk-unhide/route.ts",
    "app/api/admin/chat/rooms/[id]/memo/route.ts",
    "app/api/admin/chat/rooms/[id]/action/route.ts",
  ];
  it.each(ROOM_ROUTES)("%s = requireTradeChatRoomAdmin (requireTradeChatAdmin 직접 호출 없음)", (f) => {
    const code = stripComments(readRepo(f));
    expect(code).toContain("requireTradeChatRoomAdmin(");
    expect(code).not.toMatch(/\brequireTradeChatAdmin\s*\(/);
  });

  it("목록 GET 은 roomType 을 받으면 방 종류 검사를 한다", () => {
    const code = stripComments(readRepo("app/api/admin/chat/rooms/route.ts"));
    expect(code).toContain("tradeChatRoomTypeForbidden(admin.actor, roomType)");
  });
});
