import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => void fn() }));
const { appendUserNotification } = vi.hoisted(() => ({ appendUserNotification: vi.fn(async () => undefined) }));
vi.mock("@/lib/notifications/append-user-notification", () => ({ appendUserNotification }));
vi.mock("@/lib/notifications/notification-user-language", () => ({ loadNotificationUserLanguage: async () => "ko" }));
vi.mock("@/lib/community-messenger/social-relations", () => ({ listBlockedEitherWayAmong: async () => new Set<string>() }));

import { notifyCommunityKeywordAlertsForNewPost } from "@/lib/community/keyword-alerts/keyword-alerts.server";
import { resolveNotificationInboxVisual } from "@/lib/notifications/notification-inbox-visual";
import { classifyMemberNotificationDomain } from "@/lib/notifications/member-notification-domain";

const POST_ID = "4184875f-822f-4bd0-b7a2-8663e29d6798";

describe("키워드 알림 — 알림 목록에서 라운지 알림으로 보임 (2026-12-05 실기: 자물쇠 아이콘)", () => {
  beforeEach(() => appendUserNotification.mockClear());

  it("보낸 알림 행이 라운지(커뮤니티) 아이콘·분류로 나온다", async () => {
    const sb = {
      rpc: vi.fn(async () => ({ data: [{ user_id: "receiver-1", keyword: "kwtest1205" }], error: null })),
    } as never;
    const r = await notifyCommunityKeywordAlertsForNewPost(sb, {
      postId: POST_ID,
      authorId: "author-1",
      title: "kwtest1205 test",
      content: "body",
    });
    expect(r.sent).toBe(1);
    const row = (appendUserNotification.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1];
    expect(row.push_kind).toBe("community");
    expect(resolveNotificationInboxVisual(row as never).kind).toBe("community");
    expect(
      classifyMemberNotificationDomain({
        notification_type: row.notification_type as string,
        push_kind: row.push_kind as string,
        event_type: "community_activity",
        meta_kind: (row.meta as { kind: string }).kind,
      } as never)
    ).toBe("community");
  });
});
