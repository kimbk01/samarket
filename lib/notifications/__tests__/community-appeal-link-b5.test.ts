/**
 * 정보 공유 어드민 4단계 B5 — 이의신청 알림 링크에 참조(제재 id·글/댓글 id)를 싣는다.
 * 참조 없이 `/support/enter` 로만 보내면 회원이 만든 문의에 reference_type 이 없어 이의신청 분류(supportAppealOrFilter)에서 빠진다
 * (운영 DB 12-02 읽기 전용 조회: COMMUNITY_* 참조 문의 0건 · 제재 0건).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const appended: Array<Record<string, unknown>> = [];
vi.mock("server-only", () => ({}));
vi.mock("@/lib/notifications/append-user-notification", () => ({
  appendUserNotification: async (_sb: unknown, row: Record<string, unknown>) => {
    appended.push(row);
    return { ok: true };
  },
}));
vi.mock("@/lib/notifications/notification-user-language", () => ({ loadNotificationUserLanguage: async () => "ko" }));

import {
  communityContentAppealHref,
  communitySanctionAppealHref,
  notifyCommunityAppealDecided,
  notifyCommunityContentModerated,
  notifyCommunitySanction,
} from "@/lib/notifications/notify-community-moderation";
import { COMMUNITY_AUTO_NOTIFICATION_ROWS } from "@/lib/notifications/community-auto-notification-keys";
import { renderNotificationCopyFromMeta } from "@/lib/notifications/notification-stored-copy";
import { supportContextFromEnterQuery } from "@/lib/support/support-enter-href";
import { isSupportCaseAppeal } from "@/lib/support/support-community-filter";
import { SUPPORT_CATEGORY_REGISTRY } from "@/lib/support/support-category-registry";

const SANCTION = "22222222-2222-4222-8222-222222222222";
const POST_ID = "33333333-3333-4333-8333-333333333333";
const COMMENT_ID = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";
const sb = {} as never;

function caseFromHref(href: string) {
  const u = new URL(href, "http://localhost");
  expect(u.pathname).toBe("/support/enter");
  const ctx = supportContextFromEnterQuery(u.searchParams);
  expect(ctx).not.toBeNull();
  return { category: ctx!.category, reference_type: ctx!.referenceType ?? null, reference_id: ctx!.referenceId ?? null };
}

beforeEach(() => {
  appended.length = 0;
});

describe("B5 이의신청 링크 참조", () => {
  it("제재 링크 → 계정(ACCOUNT) + COMMUNITY_SANCTION 참조 → 이의신청 분류에 든다", () => {
    const c = caseFromHref(communitySanctionAppealHref(SANCTION));
    expect(c).toEqual({ category: "ACCOUNT", reference_type: "COMMUNITY_SANCTION", reference_id: SANCTION });
    expect(isSupportCaseAppeal(c)).toBe(true);
  });

  it("지운 글·댓글 링크 → 기타(OTHER) + 글/댓글 참조 → 이의신청 분류에 든다 (신고 분류 아님)", () => {
    const p = caseFromHref(communityContentAppealHref({ postId: POST_ID }));
    expect(p).toEqual({ category: "OTHER", reference_type: "COMMUNITY_POST", reference_id: POST_ID });
    expect(isSupportCaseAppeal(p)).toBe(true);
    const cm = caseFromHref(communityContentAppealHref({ postId: POST_ID, commentId: COMMENT_ID }));
    expect(cm).toEqual({ category: "OTHER", reference_type: "COMMUNITY_COMMENT", reference_id: COMMENT_ID });
    expect(isSupportCaseAppeal(cm)).toBe(true);
  });

  it("고른 분류가 그 참조 유형을 허용한다 (문의 등록 시 거절되지 않음)", () => {
    const allowed = (id: string) => SUPPORT_CATEGORY_REGISTRY.find((c) => c.id === id)?.allowedReferenceTypes ?? [];
    expect(allowed("ACCOUNT")).toContain("COMMUNITY_SANCTION");
    expect(allowed("OTHER")).toEqual(expect.arrayContaining(["COMMUNITY_POST", "COMMUNITY_COMMENT"]));
  });

  it("경고·제한·기간 변경 알림 링크 = 참조 있는 이의신청 주소 · 해제·경고 철회 = 정보 공유 홈", async () => {
    for (const kind of ["warning", "restriction", "period_changed"] as const) {
      await notifyCommunitySanction(sb, { userId: USER, sanctionId: SANCTION, kind, restriction: "post", endAt: "2026-12-31T00:00:00Z", reason: "스팸" });
    }
    await notifyCommunitySanction(sb, { userId: USER, sanctionId: SANCTION, kind: "revoked" });
    await notifyCommunitySanction(sb, { userId: USER, sanctionId: SANCTION, kind: "warning_withdrawn" });
    expect(appended.map((r) => r.link_url)).toEqual([
      communitySanctionAppealHref(SANCTION),
      communitySanctionAppealHref(SANCTION),
      communitySanctionAppealHref(SANCTION),
      "/philife",
      "/philife",
    ]);
    // 기간 변경은 같은 제재에 여러 번 생길 수 있어 dedupeId 로 구분한다
    await notifyCommunitySanction(sb, { userId: USER, sanctionId: SANCTION, kind: "period_changed", dedupeId: "2027-01-01T00:00:00Z" });
    expect(appended.at(-1)!.dedupe_key).toBe(`community_sanction:${USER}:period_changed:${SANCTION}:2027-01-01T00:00:00Z`);
    expect(appended[3].dedupe_key).toBe(`community_sanction:${USER}:revoked:${SANCTION}`);
  });

  it("글 삭제 알림 링크 = 글 참조 이의신청 주소 · 댓글 삭제 = 댓글 참조 · 숨김은 글 화면 그대로", async () => {
    await notifyCommunityContentModerated(sb, { userId: USER, postId: POST_ID, kind: "deleted", dedupeId: "a1" });
    await notifyCommunityContentModerated(sb, { userId: USER, postId: POST_ID, commentId: COMMENT_ID, kind: "deleted", dedupeId: "a2" });
    await notifyCommunityContentModerated(sb, { userId: USER, postId: POST_ID, kind: "hidden", dedupeId: "a3" });
    expect(appended[0].link_url).toBe(communityContentAppealHref({ postId: POST_ID }));
    expect(appended[1].link_url).toBe(communityContentAppealHref({ postId: POST_ID, commentId: COMMENT_ID }));
    expect(String(appended[2].link_url)).not.toContain("/support/enter");
  });

  it("이의신청 판정 결과 알림: 인정·기각 각 문구 · 문의 화면 링크 · 문의마다 1번 · 자동 알림 문구 표에 있음", async () => {
    const CASE = "66666666-6666-4666-8666-666666666666";
    await notifyCommunityAppealDecided(sb, {
      userId: USER,
      caseId: CASE,
      decision: "accepted",
      reason: "오해",
      effects: { sanctionLifted: "restriction", postRestored: true, replied: true },
    });
    await notifyCommunityAppealDecided(sb, { userId: USER, caseId: CASE, decision: "rejected", reason: null });
    expect(appended[0]).toMatchObject({
      link_url: `/support/cases/${CASE}`,
      dedupe_key: `community_appeal_decided:${USER}:${CASE}`,
      title: "이의신청이 받아들여졌습니다",
    });
    expect(appended[0].body).toBe("검토 결과 이의신청을 받아들였습니다. 사유: 오해 활동 제한이 해제됐습니다. 숨긴 글이 다시 공개됐습니다. 답변이 등록됐습니다.");
    // 효과는 키로 저장 — 다시 그릴 때 보는 사람 언어로 (언어를 바꿔도 섞이지 않음)
    const meta = appended[0].meta as Record<string, unknown>;
    expect(meta.varKeys).toEqual({
      sanctionEffect: "notify_community_appeal_effect_restriction_lifted",
      contentEffect: "notify_community_appeal_effect_post_restored",
      replyEffect: "notify_community_appeal_effect_replied",
    });
    expect(meta.peerFallback).toBeUndefined();
    expect(renderNotificationCopyFromMeta("en", meta, "body")).toBe(
      "We reviewed your appeal and accepted it. Reason: 오해 Your restriction was lifted. Your hidden post is visible again. We replied to your inquiry."
    );
    expect(renderNotificationCopyFromMeta("ko", meta, "body")).toBe(appended[0].body);
    expect(appended[1]).toMatchObject({ title: "이의신청 검토 결과를 알려 드립니다", body: "검토 결과 기존 조치를 유지합니다. 사유: -" });
    // 효과 없는 판정 — 빈 자리는 "" 로 저장돼 다시 그려도 틀 글자({…})가 남지 않는다
    expect(renderNotificationCopyFromMeta("en", appended[1].meta as Record<string, unknown>, "body")).toBe(
      "We reviewed your appeal and kept the decision. Reason: -"
    );
    expect((appended[1].meta as Record<string, unknown>).action).toBe("appeal_rejected");
    const ids = COMMUNITY_AUTO_NOTIFICATION_ROWS.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining(["appeal_accepted", "appeal_rejected"]));
  });
});
