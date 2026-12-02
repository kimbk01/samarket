/**
 * 알림 1단계 재감사(2026-12-02) — 운영 반영 뒤 독립 감사에서 나온 결함의 실패 재현.
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { campaignResultBadge } from "@/lib/admin/notification-campaigns/campaign-list-kind";
import {
  CAMPAIGN_CATEGORY_LABEL_KEYS,
  CAMPAIGN_CHANNEL_LABEL_KEYS,
  CAMPAIGN_TARGET_LABEL_KEYS,
} from "@/lib/admin/notification-campaigns/campaign-display-labels";
import { adminNotifS1CoreMessages } from "@/lib/i18n/catalog/admin-notif-s1-core";
import { listAppReleaseHistoryRecipients } from "@/lib/admin/notification-history/app-release-recipients.server";

describe("결과 배지 — 옛 「푸시만」 알림", () => {
  it("모두 도착하면 「완료」 (알림함 기록 0 을 부족으로 보지 않음)", () => {
    expect(
      campaignResultBadge({ status: "sent", channel: "push_only", stats: { target: 3, inbox: 0, push_fail: 0, push_none: 0 } })
    ).toBe("ok");
  });
  it("푸시를 못 받은 회원이 있으면 「일부」, 실패는 「실패」", () => {
    expect(
      campaignResultBadge({ status: "sent", channel: "push_only", stats: { target: 3, inbox: 0, push_fail: 0, push_none: 1 } })
    ).toBe("partial");
    expect(
      campaignResultBadge({ status: "sent", channel: "push_only", stats: { target: 3, inbox: 0, push_fail: 1, push_none: 0 } })
    ).toBe("fail");
  });
  it("알림함 + 푸시는 그대로 알림함 부족을 본다", () => {
    expect(
      campaignResultBadge({ status: "sent", channel: "push_and_in_app", stats: { target: 3, inbox: 2, push_fail: 0, push_none: 0 } })
    ).toBe("partial");
  });
});

describe("이름표 단일 정의", () => {
  it("받는 사람·전달 방법·분류 키가 모두 카탈로그 ko·en 에 있다", () => {
    const keys = [
      ...Object.values(CAMPAIGN_TARGET_LABEL_KEYS),
      ...Object.values(CAMPAIGN_CHANNEL_LABEL_KEYS),
      ...Object.values(CAMPAIGN_CATEGORY_LABEL_KEYS),
    ];
    for (const k of keys) {
      expect(k in adminNotifS1CoreMessages.ko, k).toBe(true);
      expect(k in adminNotifS1CoreMessages.en, k).toBe(true);
    }
  });
});

describe("앱 업데이트 받은 사람 창 — 버전 거르기는 DB 에서 먼저", () => {
  function fakeSvc() {
    const calls: Array<[string, string, unknown]> = [];
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "order", "in"]) chain[m] = () => chain;
    chain.eq = (col: string, v: unknown) => (calls.push(["eq", col, v]), chain);
    chain.is = (col: string, v: unknown) => (calls.push(["is", col, v]), chain);
    chain.range = async () => ({ data: [], error: null });
    return { svc: { from: () => chain } as never, calls };
  }
  it("버전 번호가 있으면 version_code 로 거른 뒤 상한을 건다", async () => {
    const { svc, calls } = fakeSvc();
    await listAppReleaseHistoryRecipients(svc, "android", 89);
    expect(calls).toContainEqual(["eq", "display_payload->legacyMeta->>version_code", "89"]);
  });
  it("번호 없는 옛 기록은 version_code 가 비어 있는 행만", async () => {
    const { svc, calls } = fakeSvc();
    await listAppReleaseHistoryRecipients(svc, "ios", null);
    expect(calls).toContainEqual(["is", "display_payload->legacyMeta->>version_code", null]);
  });
});

describe("2단계 — 분류를 회원 알림 행에 저장", () => {
  it("display_payload.noticeCategory 에 고른 분류가 남고 campaignType 은 그대로", async () => {
    const { buildAdminCampaignNotificationPresentation } = await import(
      "@/lib/admin/notification-campaigns/campaign-notification-presentation"
    );
    const p = buildAdminCampaignNotificationPresentation({
      title: "t",
      body: "b",
      type: "system",
      channel: "push_and_in_app",
      noticeCategory: "update",
    });
    expect(p.displayPayload.noticeCategory).toBe("update");
    expect(p.displayPayload.campaignType).toBe("system");
    const none = buildAdminCampaignNotificationPresentation({ title: "t", body: "b", type: "notice", channel: "in_app_only" });
    expect("noticeCategory" in none.displayPayload).toBe(false);
  });
});
