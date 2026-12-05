/**
 * 라운지 호출 줄이기 설계 2026-12-06 ④ — 라우트가 방금(기억 없이) 차단 없음을 확인한 받는 사람은
 * 알림 단계가 같은 두 사람 차단 조회를 다시 하지 않는다. 목록 밖 받는 사람은 지금처럼 조회한다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/community-messenger/social-relations", () => ({
  getBlockedRelation: vi.fn(),
}));
vi.mock("@/lib/notifications/append-user-notification", () => ({
  appendUserNotification: vi.fn(async () => true),
}));
vi.mock("@/lib/chats/resolve-author-nickname", () => ({
  fetchNicknamesForUserIds: vi.fn(async () => new Map([["commenter-b", "B"], ["liker-b", "B"]])),
}));
vi.mock("@/lib/notifications/notification-user-language", () => ({
  loadNotificationUserLanguage: vi.fn(async () => "ko"),
}));

import { getBlockedRelation } from "@/lib/community-messenger/social-relations";
import { appendUserNotification } from "@/lib/notifications/append-user-notification";
import {
  notifyCommunityPostCommentReceived,
  notifyCommunityPostLikeReceived,
} from "@/lib/notifications/community-social-inapp-notify";

const sb = {} as never;
const NO_BLOCK = { blockedByMe: false, blockedByPeer: false, blockedEitherWay: false };
const BLOCKED = { blockedByMe: true, blockedByPeer: false, blockedEitherWay: true };

describe("공감 알림 — 확인된 받는 사람은 차단 재조회 0", () => {
  beforeEach(() => {
    vi.mocked(getBlockedRelation).mockReset();
    vi.mocked(appendUserNotification).mockClear();
  });

  it("blockCheckedRecipientIds 에 글쓴이가 있으면 getBlockedRelation 0번, 알림은 저장되고 행위자 확인 표시를 넘긴다", async () => {
    await notifyCommunityPostLikeReceived(sb, {
      postId: "p1",
      postAuthorUserId: "author-a",
      likerUserId: "liker-b",
      likeId: "like-1",
      blockCheckedRecipientIds: ["author-a"],
    });
    expect(getBlockedRelation).not.toHaveBeenCalled();
    expect(appendUserNotification).toHaveBeenCalledTimes(1);
    expect(vi.mocked(appendUserNotification).mock.calls[0]?.[1]).toMatchObject({
      user_id: "author-a",
      block_checked_actor_id: "liker-b",
    });
  });

  it("목록이 없으면 지금처럼 1번 조회하고, 차단이면 알림 없음", async () => {
    vi.mocked(getBlockedRelation).mockResolvedValue(BLOCKED);
    await notifyCommunityPostLikeReceived(sb, {
      postId: "p1",
      postAuthorUserId: "author-a",
      likerUserId: "liker-b",
      likeId: "like-1",
    });
    expect(getBlockedRelation).toHaveBeenCalledTimes(1);
    expect(appendUserNotification).not.toHaveBeenCalled();
  });

  it("목록에 다른 사람만 있으면 글쓴이는 조회한다 (확인 표시 없음)", async () => {
    vi.mocked(getBlockedRelation).mockResolvedValue(NO_BLOCK);
    await notifyCommunityPostLikeReceived(sb, {
      postId: "p1",
      postAuthorUserId: "author-a",
      likerUserId: "liker-b",
      likeId: "like-1",
      blockCheckedRecipientIds: ["someone-else"],
    });
    expect(getBlockedRelation).toHaveBeenCalledTimes(1);
    expect(vi.mocked(appendUserNotification).mock.calls[0]?.[1]).toMatchObject({ block_checked_actor_id: null });
  });
});

describe("댓글 알림 — 받는 사람별로 확인 여부를 따로 본다", () => {
  beforeEach(() => {
    vi.mocked(getBlockedRelation).mockReset();
    vi.mocked(appendUserNotification).mockClear();
  });

  it("글쓴이·부모 댓글 작성자 둘 다 확인됨 → 조회 0번, 알림 2건", async () => {
    await notifyCommunityPostCommentReceived(sb, {
      postId: "p1",
      postAuthorUserId: "author-a",
      commenterUserId: "commenter-b",
      commentPreview: "hi",
      commentId: "c1",
      parentCommentAuthorUserId: "parent-c",
      blockCheckedRecipientIds: ["author-a", "parent-c"],
    });
    expect(getBlockedRelation).not.toHaveBeenCalled();
    expect(appendUserNotification).toHaveBeenCalledTimes(2);
    for (const call of vi.mocked(appendUserNotification).mock.calls) {
      expect(call[1]).toMatchObject({ block_checked_actor_id: "commenter-b" });
    }
  });

  it("부모 댓글 작성자만 목록 밖 → 그 사람만 1번 조회, 차단이면 그 알림만 빠짐", async () => {
    vi.mocked(getBlockedRelation).mockResolvedValue(BLOCKED);
    await notifyCommunityPostCommentReceived(sb, {
      postId: "p1",
      postAuthorUserId: "author-a",
      commenterUserId: "commenter-b",
      commentPreview: "hi",
      commentId: "c1",
      parentCommentAuthorUserId: "parent-c",
      blockCheckedRecipientIds: ["author-a"],
    });
    expect(getBlockedRelation).toHaveBeenCalledTimes(1);
    expect(vi.mocked(getBlockedRelation).mock.calls[0]).toEqual(["parent-c", "commenter-b"]);
    expect(appendUserNotification).toHaveBeenCalledTimes(1);
    expect(vi.mocked(appendUserNotification).mock.calls[0]?.[1]).toMatchObject({ user_id: "author-a" });
  });
});
