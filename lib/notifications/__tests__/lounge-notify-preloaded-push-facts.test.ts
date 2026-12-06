/**
 * 2026-12-06 4번 — 라운지 공감·댓글 알림: 받는 사람 사실을 미리 읽었으면
 * 저장만 하고(deferPush) 저장 결과 행·저장 뒤 안전 확인·미리 읽은 설정·대상으로 발송한다(알림 다시 읽기 없음).
 * 미리 읽은 값이 없거나 상거래 알림이면 지금과 같다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const createAndDispatchNotificationEvent = vi.fn();
const dispatchNotificationEvent = vi.fn(async () => "sent");
const evaluateNotificationDeliverySafety = vi.fn(async () => ({ allow: true }));

vi.mock("@/lib/notifications/pipeline/notification-event-dispatcher", () => ({
  createAndDispatchNotificationEvent: (...a: unknown[]) => createAndDispatchNotificationEvent(...a),
  dispatchNotificationEvent: (...a: unknown[]) => dispatchNotificationEvent(...(a as [])),
}));
vi.mock("@/lib/push/dispatch/notification-delivery-safety-gate", () => ({
  evaluateNotificationDeliverySafety: (...a: unknown[]) => evaluateNotificationDeliverySafety(...(a as [])),
}));
vi.mock("@/lib/community-messenger/social-relations", () => ({ getBlockedRelation: vi.fn(async () => null) }));
vi.mock("@/lib/notifications/notification-target-from-inbox-row", () => ({
  bumpNotificationTargetFromInboxRow: vi.fn(async () => undefined),
}));
vi.mock("@/lib/notifications/publish-notification-side-effect", () => ({ publishNotificationSideEffect: vi.fn() }));
vi.mock("@/lib/notifications/notification-unread-count-cache", () => ({ invalidateNotificationUnreadCountCache: vi.fn() }));
vi.mock("@/lib/delivery/owner/apply-owner-commerce-notification-invalidate", () => ({
  applyOwnerCommerceNotificationInvalidate: vi.fn(() => false),
  resolveOwnerCommerceNotificationStoreId: vi.fn(() => null),
}));
vi.mock("@/lib/notifications/commerce-notification-push-handoff", () => ({
  markCommercePushHandoffPending: vi.fn(async () => true),
  claimCommercePushHandoffEventById: vi.fn(async () => null),
  processClaimedCommercePushHandoff: vi.fn(async () => "handed_off"),
}));

const PRE = {
  preferences: { readFailed: true as const },
  targets: [{ kind: "fcm", token: "t", platform: "android" }] as never,
};
const EVENT_ROW = { id: "evt-1", user_id: "author-a", type: "community_like", actor_user_id: "liker-b" };
const likeRow = {
  user_id: "author-a",
  notification_type: "report" as const,
  title: "t",
  push_kind: "community" as const,
  meta: { kind: "community_like", liker_id: "liker-b" },
  block_checked_actor_id: "liker-b",
};

describe("appendUserNotification preloaded_push_facts", () => {
  beforeEach(() => {
    createAndDispatchNotificationEvent.mockReset();
    createAndDispatchNotificationEvent.mockResolvedValue({ ok: true, row: EVENT_ROW, pushDeferred: true });
    dispatchNotificationEvent.mockClear();
    evaluateNotificationDeliverySafety.mockClear();
  });

  it("있으면: 저장만(deferPush) → 저장 뒤 안전 확인 → 저장 결과 행과 미리 읽은 값으로 발송", async () => {
    const { appendUserNotification } = await import("@/lib/notifications/append-user-notification");
    const ok = await appendUserNotification({} as never, { ...likeRow, preloaded_push_facts: PRE });
    expect(ok).toBe(true);
    expect(createAndDispatchNotificationEvent.mock.calls[0]?.[2]).toEqual({ deferPush: true });
    expect(evaluateNotificationDeliverySafety).toHaveBeenCalledWith({}, EVENT_ROW);
    expect(dispatchNotificationEvent).toHaveBeenCalledTimes(1);
    expect(dispatchNotificationEvent.mock.calls[0]).toEqual([
      {},
      EVENT_ROW,
      {
        appState: "background",
        preloadedChatFacts: { eventRow: EVENT_ROW, safety: { allow: true }, preferences: PRE.preferences, targets: PRE.targets },
      },
    ]);
    // 표시 값은 저장 입력에 섞이지 않는다
    expect(JSON.stringify(createAndDispatchNotificationEvent.mock.calls[0]?.[1])).not.toContain("preloaded");
  });

  it("없으면 지금과 같음 — 저장과 발송을 기존 함수가 한 번에(옵션 없음), 직접 발송 없음", async () => {
    const { appendUserNotification } = await import("@/lib/notifications/append-user-notification");
    await appendUserNotification({} as never, { ...likeRow });
    expect(createAndDispatchNotificationEvent.mock.calls[0]?.[2]).toBeUndefined();
    expect(dispatchNotificationEvent).not.toHaveBeenCalled();
    expect(evaluateNotificationDeliverySafety).not.toHaveBeenCalled();
  });

  it("중복(이미 저장된 알림)이면 발송하지 않음 — 지금과 같음", async () => {
    createAndDispatchNotificationEvent.mockResolvedValue({ ok: false, error: "duplicate", duplicate: true });
    const { appendUserNotification } = await import("@/lib/notifications/append-user-notification");
    await appendUserNotification({} as never, { ...likeRow, preloaded_push_facts: PRE });
    expect(dispatchNotificationEvent).not.toHaveBeenCalled();
  });

  it("상거래 알림에는 쓰지 않는다 (기존 인계 경로 유지)", async () => {
    const { appendUserNotification } = await import("@/lib/notifications/append-user-notification");
    await appendUserNotification({} as never, {
      user_id: "buyer",
      notification_type: "commerce",
      title: "t",
      push_kind: "delivery",
      preloaded_push_facts: PRE,
    });
    expect(evaluateNotificationDeliverySafety).not.toHaveBeenCalled();
    expect(
      dispatchNotificationEvent.mock.calls.some((c) => (c as unknown[])[2] && "preloadedChatFacts" in ((c as unknown[])[2] as object))
    ).toBe(false);
  });
});

describe("dispatchNotificationEvent — 부재중 통화는 미리 읽은 값을 버린다 (기존 보호 확인)", () => {
  it("missed_call 행은 preloadedChatFacts 를 넘기지 않는다", async () => {
    vi.doUnmock("@/lib/notifications/pipeline/notification-event-dispatcher");
    const dispatchNotificationPushIfAllowed = vi.fn(async (..._a: unknown[]) => "sent");
    vi.doMock("@/lib/notifications/pipeline/notify-push-dispatcher", () => ({ dispatchNotificationPushIfAllowed }));
    vi.resetModules();
    const real = await import("@/lib/notifications/pipeline/notification-event-dispatcher");
    await real.dispatchNotificationEvent({} as never, { id: "m", user_id: "u", type: "missed_call", category: "missed_call" } as never, {
      preloadedChatFacts: { eventRow: null, safety: { allow: true }, preferences: { readFailed: true }, targets: [] },
    });
    expect(dispatchNotificationPushIfAllowed.mock.calls[0]?.[2]).toEqual({ callPushKind: "missed_call" });
    vi.doUnmock("@/lib/notifications/pipeline/notify-push-dispatcher");
  });
});
