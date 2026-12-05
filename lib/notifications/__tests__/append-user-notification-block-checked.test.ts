/**
 * 라운지 호출 줄이기 설계 2026-12-06 ④ — `block_checked_actor_id` 가 행에서 찾은 행위자와 같을 때만
 * 차단 재조회를 건너뛴다. 다르거나 없으면 지금처럼 조회한다(다른 호출처 영향 0).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const createAndDispatchNotificationEvent = vi.fn();
const getBlockedRelation = vi.fn();
const isNotificationSuppressedForActor = vi.fn();

vi.mock("@/lib/notifications/pipeline/notification-event-dispatcher", () => ({
  createAndDispatchNotificationEvent: (...args: unknown[]) => createAndDispatchNotificationEvent(...args),
  dispatchNotificationEvent: vi.fn(async () => undefined),
}));
vi.mock("@/lib/community-messenger/social-relations", () => ({
  getBlockedRelation: (...args: unknown[]) => getBlockedRelation(...args),
}));
vi.mock("@/lib/social/user-block-ssot", () => ({
  isNotificationSuppressedForActor: (...args: unknown[]) => isNotificationSuppressedForActor(...args),
}));
vi.mock("@/lib/notifications/notification-target-from-inbox-row", () => ({
  bumpNotificationTargetFromInboxRow: vi.fn(async () => undefined),
}));
vi.mock("@/lib/notifications/publish-notification-side-effect", () => ({ publishNotificationSideEffect: vi.fn() }));
vi.mock("@/lib/notifications/notification-unread-count-cache", () => ({
  invalidateNotificationUnreadCountCache: vi.fn(),
}));
vi.mock("@/lib/delivery/owner/apply-owner-commerce-notification-invalidate", () => ({
  applyOwnerCommerceNotificationInvalidate: vi.fn(() => false),
  resolveOwnerCommerceNotificationStoreId: vi.fn(() => null),
}));
vi.mock("@/lib/notifications/commerce-notification-push-handoff", () => ({
  markCommercePushHandoffPending: vi.fn(async () => true),
  claimCommercePushHandoffEventById: vi.fn(async () => null),
  processClaimedCommercePushHandoff: vi.fn(async () => "handed_off"),
}));

const baseRow = {
  user_id: "author-a",
  notification_type: "report" as const,
  title: "t",
  push_kind: "community" as const,
  meta: { kind: "community_like", liker_id: "liker-b" },
};

describe("appendUserNotification block_checked_actor_id", () => {
  beforeEach(() => {
    vi.resetModules();
    createAndDispatchNotificationEvent.mockReset();
    createAndDispatchNotificationEvent.mockResolvedValue({ ok: true, row: { id: "evt-1", user_id: "author-a" } });
    getBlockedRelation.mockReset();
    getBlockedRelation.mockResolvedValue(null);
    isNotificationSuppressedForActor.mockReset();
    isNotificationSuppressedForActor.mockReturnValue(false);
  });

  it("행위자와 같으면 차단 조회 0번, 알림 저장", async () => {
    const { appendUserNotification } = await import("@/lib/notifications/append-user-notification");
    const ok = await appendUserNotification({} as never, { ...baseRow, block_checked_actor_id: "liker-b" });
    expect(ok).toBe(true);
    expect(getBlockedRelation).not.toHaveBeenCalled();
    expect(createAndDispatchNotificationEvent).toHaveBeenCalledTimes(1);
  });

  it("행위자와 다르면 지금처럼 조회하고 차단이면 저장 안 함", async () => {
    isNotificationSuppressedForActor.mockReturnValue(true);
    const { appendUserNotification } = await import("@/lib/notifications/append-user-notification");
    const ok = await appendUserNotification({} as never, { ...baseRow, block_checked_actor_id: "someone-else" });
    expect(ok).toBe(false);
    expect(getBlockedRelation).toHaveBeenCalledTimes(1);
    expect(createAndDispatchNotificationEvent).not.toHaveBeenCalled();
  });

  it("없으면 지금과 같이 조회", async () => {
    const { appendUserNotification } = await import("@/lib/notifications/append-user-notification");
    await appendUserNotification({} as never, { ...baseRow });
    expect(getBlockedRelation).toHaveBeenCalledWith("author-a", "liker-b");
  });

  it("확인 표시는 알림 이벤트 저장 값에 섞이지 않는다", async () => {
    const { appendUserNotification } = await import("@/lib/notifications/append-user-notification");
    await appendUserNotification({} as never, { ...baseRow, block_checked_actor_id: "liker-b" });
    expect(JSON.stringify(createAndDispatchNotificationEvent.mock.calls[0])).not.toContain("block_checked_actor_id");
  });
});
