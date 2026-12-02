/**
 * 재감사 v2 G-1 — 관리자 거래 설정 「거래 채팅 사용」(chatEnabled) 을 끄면 서버가 새 거래 채팅 시작을 막는다.
 * 실제 `runItemTradeChatStartCore` 를 가짜 DB·의존 모듈로 돌려 재현한다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const settingsState = { chatEnabled: true, allowChatAfterSold: false };
const insertCalls: string[] = [];

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  after: () => undefined,
}));
vi.mock("@/lib/admin-settings/get-app-settings-server", () => ({
  getAppSettingsServer: async () => ({ ...settingsState }),
}));
vi.mock("@/lib/auth/member-access", () => ({
  assertVerifiedMemberForAction: async () => ({ ok: true }),
}));
vi.mock("@/lib/posts/fetch-post-row-for-trade-chat", () => ({
  fetchPostRowForTradeChatById: async () => ({ id: "post-1", user_id: "seller-1", status: "active", meta: {} }),
}));
vi.mock("@/lib/chats/resolve-author-nickname", () => ({
  postAuthorUserId: (row: Record<string, unknown>) => String(row.user_id ?? ""),
}));
vi.mock("@/lib/trade/trade-activity-restriction", () => ({
  loadActiveTradeRestriction: async () => null,
}));
vi.mock("@/lib/community-messenger/social-relations", () => ({
  isBlockedEitherWay: async () => false,
}));
vi.mock("@/lib/trade/reserved-item-chat", () => ({
  shouldBlockNewItemChatForBuyer: () => false,
}));
vi.mock("@/lib/auth/require-signup-complete-api", () => ({
  requireSignupCompleteForUser: async () => ({ ok: true }),
}));
vi.mock("@/lib/security/rate-limit-presets", () => ({
  enforceTradeChatNewRoomQuota: async () => ({ ok: true }),
}));
vi.mock("@/lib/trade/ensure-messenger-room-for-trade-chat", () => ({
  ensureMessengerRoomIdForItemTrade: async () => undefined,
}));
vi.mock("@/lib/trade/persist-trade-messenger-room-link", () => ({
  persistProductChatMessengerRoomId: async () => undefined,
}));

import { runItemTradeChatStartCore } from "@/lib/trade/item-trade-chat-start-core";

/** 기존 방 없음 · 새 방 insert 는 실패로 끝내 이후 단계(메신저 연결)로 가지 않게 한다 — 여기서는 「insert 까지 갔는가」만 본다 */
function fakeSb() {
  const chain = (table: string) => {
    const b: Record<string, unknown> = {};
    const self = () => b;
    Object.assign(b, {
      select: self,
      eq: self,
      order: self,
      limit: self,
      maybeSingle: async () => ({ data: null, error: null }),
      insert: () => {
        insertCalls.push(table);
        return b;
      },
      single: async () => ({ data: null, error: { message: "stop_here", code: "XX000" } }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok),
    });
    return b;
  };
  return { from: chain } as never;
}

describe("재감사 v2 G-1 — 거래 채팅 사용 꺼짐 = 서버가 새 채팅 시작 거부", () => {
  beforeEach(() => {
    insertCalls.length = 0;
    settingsState.chatEnabled = true;
    settingsState.allowChatAfterSold = false;
  });

  it("chatEnabled=false → 403 trade_chat_disabled · 방을 만들지 않음", async () => {
    settingsState.chatEnabled = false;
    const r = await runItemTradeChatStartCore({ buyerId: "buyer-1", itemId: "post-1", sb: fakeSb() });
    expect(r.ok).toBe(false);
    expect(r.httpStatus).toBe(403);
    expect(r.body).toMatchObject({ ok: false, error: "trade_chat_disabled", code: "trade_chat_disabled" });
    expect(insertCalls).toEqual([]);
  });

  it("chatEnabled=true → 거부하지 않고 새 방 만들기로 진행", async () => {
    const r = await runItemTradeChatStartCore({ buyerId: "buyer-1", itemId: "post-1", sb: fakeSb() });
    expect(r.body).not.toMatchObject({ error: "trade_chat_disabled" });
    expect(insertCalls).toContain("chat_rooms");
  });
});
