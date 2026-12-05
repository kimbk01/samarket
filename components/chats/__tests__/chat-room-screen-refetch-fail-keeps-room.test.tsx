// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bootstrapMock = vi.fn();
const detailMock = vi.fn();
const retryRegistrations: Array<{ name: string; active: boolean }> = [];

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock("@/components/chats/ChatDetailView", () => ({
  ChatDetailView: ({ room, onRoomReload }: { room: { id: string }; onRoomReload: () => void }) => (
    <div data-testid="chat-detail" data-room={room.id}>
      <button type="button" data-testid="room-reload" onClick={onRoomReload} />
    </div>
  ),
}));
vi.mock("@/components/chats/use-trade-chat-resolved-viewer", () => ({ useTradeChatResolvedViewer: () => undefined }));
vi.mock("@/lib/auth/get-current-user", () => ({ getSyncViewerUserIdForClient: () => "u1" }));
vi.mock("@/lib/auth/resource-access-denied-flow", () => ({ redirectResourceAccessDenied: vi.fn() }));
vi.mock("@/lib/chats/fetch-chat-room-detail-api", () => ({
  fetchChatRoomDetailApi: (...a: unknown[]) => detailMock(...a),
  peekChatRoomDetailMemory: () => null,
  updateChatRoomDetailMemory: () => undefined,
}));
vi.mock("@/lib/chats/fetch-chat-room-messages-api", () => ({
  peekIntegratedChatRoomMessagesCache: () => null,
  peekLegacyChatRoomMessagesCache: () => null,
  updateIntegratedChatRoomMessagesCache: () => undefined,
  updateLegacyChatRoomMessagesCache: () => undefined,
}));
vi.mock("@/lib/chats/fetch-chat-room-bootstrap-api", () => ({
  fetchChatRoomBootstrapApi: (...a: unknown[]) => bootstrapMock(...a),
}));
vi.mock("@/lib/chats/trade-chat-entry-client", () => ({
  readTradeChatEntryMark: () => null,
  patchTradeChatEntryMark: () => null,
}));
vi.mock("@/lib/notifications/client/notification-event-read-client", () => ({
  postNotificationThreadRead: () => Promise.resolve(),
}));
vi.mock("@/lib/ui/use-notification-surface-explicit-chat-rooms", () => ({
  useNotificationSurfaceTradeChatRoom: () => undefined,
}));
vi.mock("@/lib/ui/use-refetch-on-page-show", () => ({ useRefetchOnPageShowRestore: () => undefined }));
vi.mock("@/lib/ui/network-policy", () => ({
  scheduleWhenBrowserIdle: () => 1,
  cancelScheduledWhenBrowserIdle: () => undefined,
}));
vi.mock("@/lib/app-resume/use-retry-on-reconnect", () => ({
  useRetryOnReconnect: (name: string, active: boolean) => {
    retryRegistrations.push({ name, active });
  },
}));

import { ChatRoomScreen } from "@/components/chats/ChatRoomScreen";
import type { ChatRoom } from "@/lib/types/chat";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const room = { id: "r1", source: "chat_room" } as unknown as ChatRoom;
let root: Root;
let host: HTMLDivElement;
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);

/** 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §7-21 — 거래 채팅방 다시 받기 실패 */
describe("거래 채팅방 — 다시 받기 실패가 보이던 방을 지우지 않는다", () => {
  beforeEach(() => {
    bootstrapMock.mockReset();
    detailMock.mockReset();
    retryRegistrations.length = 0;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("같은 방이 보이는 중 일시 실패(network) → 방 그대로, 실패 화면 없음", async () => {
    bootstrapMock.mockResolvedValue({ ok: false, status: 0, code: "network" });
    await act(async () =>
      root.render(
        <ChatRoomScreen roomId="r1" listHref="/chats" initialViewerUserId="u1" serverBootstrap={{ room, messages: [] }} />
      )
    );
    expect(q("chat-detail")).not.toBeNull();
    await act(async () => (q("room-reload") as HTMLButtonElement).click());
    expect(bootstrapMock).toHaveBeenCalledTimes(1);
    expect(q("chat-detail")).not.toBeNull();
    expect(q("trade-chat-room-load-failure")).toBeNull();
  });

  it("보여 줄 방 없이 실패 → 표준 실패 화면 + 연결 복귀 자동 다시 읽기 등록", async () => {
    bootstrapMock.mockResolvedValue({ ok: false, status: 0, code: "network" });
    await act(async () => root.render(<ChatRoomScreen roomId="r1" listHref="/chats" initialViewerUserId="u1" />));
    expect(q("chat-detail")).toBeNull();
    expect(q("trade-chat-room-load-failure")).not.toBeNull();
    expect(retryRegistrations.filter((r) => r.name === "trade-chat-room").at(-1)).toEqual({ name: "trade-chat-room", active: true });
    // 표준 실패 화면의 자동 다시 읽기는 꺼 둔다 — 화면이 같은 다시 읽기를 이미 등록(두 번 부르지 않음 · 최종 감사 2026-12-06 결함 4)
    expect(retryRegistrations.filter((r) => r.name === "trade-chat-room-load-failure").every((r) => !r.active)).toBe(true);
  });
});
