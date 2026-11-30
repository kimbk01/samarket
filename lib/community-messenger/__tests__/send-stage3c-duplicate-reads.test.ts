/**
 * 메시지 보내기 3c — 보내기 1건 안의 같은 읽기 반복 제거
 * 설계: docs/audit/supabase-request-surge-2026-11-18/message-send-stage3c-duplicate-reads-design-2026-12-01.md
 */
import { describe, expect, it, vi, beforeEach } from "vitest";

const invalidateOwnerHubBadgeCache = vi.fn();
vi.mock("@/lib/chats/owner-hub-badge-cache", async (orig) => ({
  ...(await orig<typeof import("@/lib/chats/owner-hub-badge-cache")>()),
  invalidateOwnerHubBadgeCache: (...args: unknown[]) => invalidateOwnerHubBadgeCache(...args),
}));

vi.mock("@/lib/social/user-block-ssot", () => ({
  fetchBlockedPairFromSb: vi.fn(async () => ({ blockedByMe: false, blockedByPeer: false, blockedEitherWay: false })),
}));
vi.mock("@/lib/community-messenger/social-relations", () => ({
  fetchFriendRequestRejectedByPeer: vi.fn(async () => false),
}));

import {
  bumpChatRoomTargetsForRecipientsBatch,
  invalidateBadgeTargetCaches,
} from "@/lib/notifications/notification-targets";
import { assertDirectRoomCommunicationNotBlocked } from "@/lib/community-messenger/direct-room-communication-gate";
import {
  loadMessageNotificationDisplaySharedContext,
  messageRowFromPreloaded,
} from "@/lib/notifications/display/load-message-notification-display-context";
import { storedMessageFromRpcRow } from "@/lib/community-messenger/service";

type Row = Record<string, unknown>;

/** 표별 호출 수를 세는 가짜 Supabase — 표마다 고정 응답 */
function fakeSb(tables: Record<string, unknown>) {
  const calls: Record<string, number> = {};
  const builder = (table: string) => {
    const data = tables[table] ?? null;
    const b: Record<string, unknown> = {};
    const self = () => b;
    for (const k of ["select", "eq", "or", "in", "is", "not", "order", "limit", "neq"]) b[k] = self;
    b.maybeSingle = async () => ({ data: Array.isArray(data) ? (data[0] ?? null) : data, error: null });
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve({ data, error: null }).then(res, rej);
    return b;
  };
  const sb = {
    from: (table: string) => {
      calls[table] = (calls[table] ?? 0) + 1;
      return builder(table);
    },
    rpc: vi.fn(),
  };
  return { sb, calls };
}

describe("3c-1 보내기 묶음 배지 무효화 = 메신저 출처", () => {
  beforeEach(() => invalidateOwnerHubBadgeCache.mockReset());

  it("묶음 경로는 바뀐 사람마다 lazySnapshot + source messenger 로 무효화한다(거래 채팅 목록 사본 재생성 안 함)", async () => {
    const rpc = vi.fn(async () => ({ data: { ok: true, changed: ["u1", "u2"], failed: [] }, error: null }));
    const r = await bumpChatRoomTargetsForRecipientsBatch({ rpc } as never, { userIds: ["u1", "u2"], roomId: "room-1" });
    expect(r).toEqual({ failed: [] });
    expect(invalidateOwnerHubBadgeCache.mock.calls).toEqual([
      ["u1", { lazySnapshot: true, source: "messenger" }],
      ["u2", { lazySnapshot: true, source: "messenger" }],
    ]);
  });

  it("다른 호출부(인자 없음)는 예전 그대로 — 옵션 없이 무효화(즉시 재생성·거래 사본 무효화 유지)", () => {
    invalidateBadgeTargetCaches("u9", "store-1");
    expect(invalidateOwnerHubBadgeCache).toHaveBeenCalledWith("u9", undefined);
    invalidateBadgeTargetCaches("u8", null, { lazySnapshot: true });
    expect(invalidateOwnerHubBadgeCache).toHaveBeenLastCalledWith("u8", { lazySnapshot: true });
  });
});

describe("3c-2 1:1 차단 확인 — 방 행 1번", () => {
  const generalRoom = { room_type: "direct", chat_domain: "general_direct", direct_key: "peer-a:peer-b" };

  it("도메인 증거가 없으면 방 행을 한 번만 읽는다(예전 2번)", async () => {
    const { sb, calls } = fakeSb({
      community_messenger_rooms: generalRoom,
      community_messenger_participants: [{ user_id: "peer-a", left_at: null }, { user_id: "peer-b", left_at: null }],
    });
    const r = await assertDirectRoomCommunicationNotBlocked({ viewerUserId: "peer-a", roomId: "room-1", supabase: sb as never });
    expect(r).toEqual({ ok: true, peerUserId: "peer-b", readmitPeerUserId: null });
    expect(calls.community_messenger_rooms).toBe(1);
  });

  it("도메인 증거가 있으면 상대 판정이 지금처럼 방 행을 직접 1번 읽는다", async () => {
    const { sb, calls } = fakeSb({
      community_messenger_rooms: generalRoom,
      community_messenger_participants: [{ user_id: "peer-a", left_at: null }],
    });
    const r = await assertDirectRoomCommunicationNotBlocked({
      viewerUserId: "peer-a",
      roomId: "room-1",
      supabase: sb as never,
      domainEvidence: { roomType: "direct", chatDomain: "general_direct", directKey: "peer-a:peer-b", hasProductChatLink: false, hasStoreOrderLink: false },
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.peerUserId).toBe("peer-b");
      /** 상대가 참여자 행에 없음 → 나간 일반 1:1 → 되살릴 상대(기존 판정과 같음) */
      expect(r.readmitPeerUserId).toBe("peer-b");
    }
    expect(calls.community_messenger_rooms).toBe(1);
    expect(calls.product_chats ?? 0).toBe(0);
  });

  it("거래 연결 방은 차단 확인 비대상 — 판정 그대로(상대 없음)", async () => {
    const { sb, calls } = fakeSb({
      community_messenger_rooms: { room_type: "direct", chat_domain: "trade", direct_key: "trade_x" },
      community_messenger_participants: [],
      product_chats: { id: "pc-1" },
    });
    const r = await assertDirectRoomCommunicationNotBlocked({ viewerUserId: "peer-a", roomId: "room-1", supabase: sb as never });
    expect(r).toEqual({ ok: true, peerUserId: null });
    expect(calls.community_messenger_rooms).toBe(1);
  });

  it("차단이면 거부 — 판정 그대로", async () => {
    const { fetchBlockedPairFromSb } = await import("@/lib/social/user-block-ssot");
    vi.mocked(fetchBlockedPairFromSb).mockResolvedValueOnce({ blockedByMe: true, blockedByPeer: false, blockedEitherWay: true });
    const { sb } = fakeSb({
      community_messenger_rooms: generalRoom,
      community_messenger_participants: [{ user_id: "peer-a", left_at: null }, { user_id: "peer-b", left_at: null }],
    });
    const r = await assertDirectRoomCommunicationNotBlocked({ viewerUserId: "peer-a", roomId: "room-1", supabase: sb as never });
    expect(r).toEqual({ ok: false, error: "blocked_target", peerUserId: "peer-b" });
  });
});

describe("3c-3 알림 표시 — 전송 RPC 가 돌려준 메시지 행 재사용", () => {
  it("RPC 행에서 종류·본문만 꺼낸다 · 종류가 없으면 null(기존 조회)", () => {
    expect(storedMessageFromRpcRow({ message_type: "text", content: "  안녕  ", id: "m1" } as Row)).toEqual({
      messageType: "text",
      content: "  안녕  ",
    });
    expect(storedMessageFromRpcRow({ content: "x" } as Row)).toBeNull();
    expect(storedMessageFromRpcRow(null)).toBeNull();
    expect(storedMessageFromRpcRow({ message_type: "text", content: null } as Row)).toEqual({ messageType: "text", content: null });
  });

  it("정리 규칙이 DB 조회(loadMessageRow)와 같다 — 앞뒤 공백·빈 값", () => {
    expect(messageRowFromPreloaded({ messageType: "text", content: "  hi " })).toEqual({ messageType: "text", textContent: "hi" });
    expect(messageRowFromPreloaded({ messageType: " ", content: "   " })).toEqual({ messageType: "text", textContent: null });
  });

  it("미리 받은 행이 있으면 메시지 표를 읽지 않고 같은 결과를 낸다", async () => {
    const tables = {
      community_messenger_rooms: { id: "room-1", room_type: "direct", chat_domain: "general_direct", direct_key: "a:b", title: null },
      profiles: { id: "a", nickname: "보낸이", avatar_url: null },
      community_messenger_messages: { message_type: "text", content: "  안녕하세요 ", metadata: null },
      user_settings: [],
    };
    const before = fakeSb(tables);
    const viaDb = await loadMessageNotificationDisplaySharedContext(before.sb as never, {
      roomId: "room-1",
      messageId: "m1",
      senderUserId: "a",
      recipientUserIds: ["b"],
      preview: "안녕하세요",
    });
    const after = fakeSb(tables);
    const viaPreloaded = await loadMessageNotificationDisplaySharedContext(after.sb as never, {
      roomId: "room-1",
      messageId: "m1",
      senderUserId: "a",
      recipientUserIds: ["b"],
      preview: "안녕하세요",
      preloadedMessage: { messageType: "text", content: "  안녕하세요 " },
    });
    expect(before.calls.community_messenger_messages).toBe(1);
    expect(after.calls.community_messenger_messages ?? 0).toBe(0);
    expect(viaPreloaded).toEqual(viaDb);
    expect(viaPreloaded.textContent).toBe("안녕하세요");
  });
});
