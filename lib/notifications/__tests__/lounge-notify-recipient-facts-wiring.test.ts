/**
 * 2026-12-06 4번 — 라운지 공감·댓글 알림이 받는 사람 사실(DB 함수 1번)을 쓰고, 없으면 지금 경로로 간다.
 * 댓글 라우트의 알림 목표 갱신은 라우트가 확인한 행위자면 차단을 다시 읽지 않는다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/community-messenger/social-relations", () => ({ getBlockedRelation: vi.fn(async () => ({ blockedByMe: false, blockedByPeer: false, blockedEitherWay: false })) }));
vi.mock("@/lib/notifications/append-user-notification", () => ({ appendUserNotification: vi.fn(async () => true) }));
vi.mock("@/lib/chats/resolve-author-nickname", () => ({
  fetchNicknamesForUserIds: vi.fn(async () => new Map([["liker-b", "B"], ["commenter-b", "B"]])),
}));
vi.mock("@/lib/notifications/notification-user-language", () => ({
  loadNotificationUserLanguage: vi.fn(async () => "ko"),
}));
vi.mock("@/lib/notifications/notification-recipient-push-facts.server", () => ({
  loadNotificationRecipientPushFacts: vi.fn(),
}));

import { getBlockedRelation } from "@/lib/community-messenger/social-relations";
import { appendUserNotification } from "@/lib/notifications/append-user-notification";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { notifySafeT } from "@/lib/notifications/notify-safe-translate";
import { loadNotificationRecipientPushFacts } from "@/lib/notifications/notification-recipient-push-facts.server";
import {
  notifyCommunityPostCommentReceived,
  notifyCommunityPostLikeReceived,
} from "@/lib/notifications/community-social-inapp-notify";

const FACTS = {
  language: "en" as const,
  preferences: { readFailed: true as const },
  targets: [] as never[],
};

describe("라운지 알림 — 받는 사람 사실 1번", () => {
  beforeEach(() => {
    vi.mocked(appendUserNotification).mockClear();
    vi.mocked(loadNotificationUserLanguage).mockClear();
    vi.mocked(loadNotificationRecipientPushFacts).mockReset();
  });

  it("공감: 사실이 있으면 언어 따로 읽지 않고, 그 언어·미리 읽은 값을 알림에 넘긴다", async () => {
    vi.mocked(loadNotificationRecipientPushFacts).mockResolvedValue(FACTS);
    await notifyCommunityPostLikeReceived({} as never, {
      postId: "p1",
      postAuthorUserId: "author-a",
      likerUserId: "liker-b",
      likeId: "like-1",
      blockCheckedRecipientIds: ["author-a"],
    });
    expect(loadNotificationUserLanguage).not.toHaveBeenCalled();
    const row = vi.mocked(appendUserNotification).mock.calls[0]?.[1] as Record<string, unknown>;
    expect(row.preloaded_push_facts).toEqual({ preferences: FACTS.preferences, targets: FACTS.targets });
    // 문구는 사실의 언어(en)로 — 지금 경로 언어(ko 모킹)가 아님
    expect(row.title).toBe(notifySafeT("en", "notify_community_like_title"));
    expect(row.title).not.toBe(notifySafeT("ko", "notify_community_like_title"));
    expect(vi.mocked(loadNotificationRecipientPushFacts).mock.calls[0]?.[1]).toBe("author-a");
  });

  it("공감: 사실이 없으면(함수 없음·오류) 지금처럼 언어만 읽고 미리 읽은 값 없음", async () => {
    vi.mocked(loadNotificationRecipientPushFacts).mockResolvedValue(null);
    await notifyCommunityPostLikeReceived({} as never, {
      postId: "p1",
      postAuthorUserId: "author-a",
      likerUserId: "liker-b",
      likeId: "like-1",
      blockCheckedRecipientIds: ["author-a"],
    });
    expect(loadNotificationUserLanguage).toHaveBeenCalledTimes(1);
    const row = vi.mocked(appendUserNotification).mock.calls[0]?.[1] as Record<string, unknown>;
    expect(row.preloaded_push_facts).toBeNull();
  });

  it("댓글: 받는 사람(글쓴이·원댓글 쓴이)마다 사실 1번, 차단 확인된 사람만", async () => {
    vi.mocked(loadNotificationRecipientPushFacts).mockResolvedValue(FACTS);
    await notifyCommunityPostCommentReceived({} as never, {
      postId: "p1",
      postAuthorUserId: "author-a",
      commenterUserId: "commenter-b",
      commentPreview: "hi",
      commentId: "c1",
      parentCommentAuthorUserId: "parent-c",
      blockCheckedRecipientIds: ["author-a", "parent-c"],
    });
    expect(vi.mocked(loadNotificationRecipientPushFacts).mock.calls.map((c) => c[1])).toEqual(["author-a", "parent-c"]);
    expect(getBlockedRelation).not.toHaveBeenCalled();
    expect(vi.mocked(appendUserNotification)).toHaveBeenCalledTimes(2);
  });
});

describe("bumpNotificationTarget blockCheckedActorId", () => {
  it("행위자와 같으면 차단 조회 0번 · 다르면 지금처럼 조회", async () => {
    const { bumpNotificationTarget } = await import("@/lib/notifications/notification-targets");
    const sb = { rpc: vi.fn(async () => ({ data: false, error: null })) };
    vi.mocked(getBlockedRelation).mockClear();
    await bumpNotificationTarget(sb as never, {
      userId: "author-a",
      targetType: "community_post",
      targetId: "p1",
      scope: "consumer",
      actorUserId: "commenter-b",
      blockCheckedActorId: "commenter-b",
    });
    expect(getBlockedRelation).not.toHaveBeenCalled();
    expect(sb.rpc).toHaveBeenCalledTimes(1);

    await bumpNotificationTarget(sb as never, {
      userId: "author-a",
      targetType: "community_post",
      targetId: "p1",
      scope: "consumer",
      actorUserId: "commenter-b",
      blockCheckedActorId: "someone-else",
    });
    expect(getBlockedRelation).toHaveBeenCalledWith("author-a", "commenter-b");
  });
});
