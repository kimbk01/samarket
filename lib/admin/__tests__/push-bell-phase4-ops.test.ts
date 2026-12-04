import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { describe, expect, it } from "vitest";
import { withCatalogCopy } from "@/lib/i18n/__tests__/support/source-with-catalog-copy";
import { existsSync, readFileSync } from "node:fs";
import {
  adminActionQueueIsNotNotificationDeliveryCopy,
  distributionBellLifecycleNotice,
  distributionPushLifecycleNotice,
  notificationAudienceOperatorLabel,
  notificationCampaignManageHref,
  notificationCampaignStatusOperatorLabel,
  notificationChannelEventRequirement,
  NOTIFICATIONS_SEND_HREF,
} from "@/lib/admin/promotion-ownership-visibility";
import {
  assertApproveIsNotPublishOrSend,
  assertSaveIsNotSend,
  promotionAdminActionLabel,
} from "@/lib/admin/promotion-operation-actions";
import {
  resolveApprovedMarketingLandingRoute,
  validateOfficialCampaignSource,
} from "@/lib/admin/notification-campaigns/campaign-source-authority";
import { buildPlatformEventDetailPath } from "@/lib/platform-events/types";

const ROOT = process.cwd();
const read = (path: string) => withCatalogCopy(readFileSync(`${ROOT}/${path}`, "utf8"));

describe("Phase 4 — Push / Bell operational UX", () => {
  it("옛 「알림」 안내 화면(푸시/알림함 카드)은 삭제하고 알림 보내기로 보낸다 (알림 감사 2026-12-02 페이지 4)", () => {
    expect(existsSync(`${ROOT}/components/admin/platform-promotion/AdminPromotionNotificationsHubClient.tsx`)).toBe(false);
    // 어드민 감사 9단계 L6: 이동만 하던 화면은 next.config 이동 표(config/admin-legacy-redirects.json) 한 곳
    expect(existsSync(`${ROOT}/app/admin/platform-promotion/notifications/page.tsx`)).toBe(false);
    const legacy = JSON.parse(readFileSync(`${ROOT}/config/admin-legacy-redirects.json`, "utf8")) as Array<{ source: string; destination: string }>;
    expect(legacy.find((r) => r.source === "/admin/platform-promotion/notifications")?.destination).toBe("/admin/notifications");
  });

  it("Action Queue is explicitly not Push/Bell delivery", () => {
    expect(adminActionQueueIsNotNotificationDeliveryCopy("ko")).toMatch(/Action Queue/);
    expect(adminActionQueueIsNotNotificationDeliveryCopy("ko")).toMatch(/Push|알림함/);
    const queue = read("lib/admin/admin-action-queue.ts");
    expect(queue).toMatch(/notification_events|Member notification/i);
  });

  it("Event is optional for both Push and Bell (standalone allowed)", () => {
    expect(notificationChannelEventRequirement("push")).toBe("optional");
    expect(notificationChannelEventRequirement("bell")).toBe("optional");
  });

  it("maps campaign statuses and audiences without inventing DB fields", () => {
    expect(notificationCampaignStatusOperatorLabel("draft", "ko")).toBe("초안");
    expect(notificationCampaignStatusOperatorLabel("sent", "ko")).toBe("발송 완료");
    expect(notificationCampaignStatusOperatorLabel("sent", "ko")).not.toBe("전달 완료");
    expect(notificationAudienceOperatorLabel("marketing_opt_in", "ko")).toContain("마케팅");
    expect(notificationAudienceOperatorLabel("all", "ko")).toBe("전체");
  });

  it("Dist Push draft ≠ send; deep-link is canonical notification campaign", () => {
    const off = distributionPushLifecycleNotice({
      enabled: false,
      channelRefId: null,
      lang: "ko",
    });
    expect(off.kind).toBe("off");
    expect(off.saveDoesNotSend).toMatch(/저장만으로/);

    const pending = distributionPushLifecycleNotice({
      enabled: true,
      channelRefId: null,
      lang: "ko",
    });
    expect(pending.kind).toBe("will_draft");
    expect(pending.manageHref).toBeNull();

    const linked = distributionPushLifecycleNotice({
      enabled: true,
      channelRefId: "camp-push-1",
      lang: "ko",
    });
    expect(linked.kind).toBe("draft_linked");
    expect(linked.manageHref).toBe(notificationCampaignManageHref("camp-push-1"));
    expect(linked.manageHref).toBe("/admin/notifications/camp-push-1");
    expect(linked.campaignSourceNote).toMatch(/게시 후 Push|after the event is published/);

    const published = distributionPushLifecycleNotice({
      enabled: true,
      channelRefId: "camp-push-1",
      eventPublication: { status: "published" },
      lang: "ko",
    });
    expect(published.campaignSourceNote).toMatch(/게시된 이벤트는 Push/);
  });

  it("Dist Bell draft ≠ member inbox row", () => {
    const linked = distributionBellLifecycleNotice({
      enabled: true,
      channelRefId: "camp-bell-1",
      lang: "ko",
    });
    expect(linked.kind).toBe("draft_linked");
    expect(linked.saveDoesNotCreateInbox).toMatch(/알림함 행/);
    expect(linked.manageHref).toBe("/admin/notifications/camp-bell-1");
  });

  it("Event /events/{id} is not a generic landing; published Event identity is the source", () => {
    const eventPath = buildPlatformEventDetailPath("evt-qa-1");
    expect(eventPath).toMatch(/^\/events\//);
    expect(resolveApprovedMarketingLandingRoute(eventPath)).toBeNull();
    expect(resolveApprovedMarketingLandingRoute("/market")).toBe("/market");
    expect(
      validateOfficialCampaignSource({
        campaign_type: "marketing",
        deeplink_url: eventPath,
      }).ok
    ).toBe(false);
    const bound = validateOfficialCampaignSource({
      campaign_type: "marketing",
      deeplink_url: eventPath,
      target_payload: { platform_event_id: "evt-qa-1" },
    });
    expect(bound.ok).toBe(true);
    if (bound.ok) {
      expect(bound.mode).toBe("platform_event");
      expect(bound.content_id).toBe("evt-qa-1");
    }
  });

  it("Dist panel keeps Save ≠ Send and independent Push/Bell sections", () => {
    const dist = read(
      "components/admin/platform-events/AdminPlatformEventDistributionPanel.tsx"
    );
    expect(dist).toContain("data-admin-event-push-editor");
    expect(dist).toContain("data-admin-event-bell-editor");
    expect(dist).toContain("data-admin-push-save-not-send");
    expect(dist).toContain("data-admin-bell-save-not-inbox");
    expect(dist).toContain("data-admin-push-dist-manage-link");
    expect(dist).toContain("data-admin-bell-dist-manage-link");
    expect(dist).toContain("pushDispatchCount");
    expect(dist).toContain("push_dispatch_on_save_forbidden");
    expect(dist).not.toMatch(/auto.?send|autoSend|dispatchPushOnSave/i);
  });

  it("SAVE ≠ SEND and APPROVE ≠ SEND remain locked", () => {
    expect(assertSaveIsNotSend()).toBe(true);
    expect(assertApproveIsNotPublishOrSend()).toBe(true);
    expect(promotionAdminActionLabel("SEND_PUSH", "ko")).toBe("Push 보내기");
    expect(promotionAdminActionLabel("SAVE", "ko")).toBe("저장");
  });

  it("content_visit coordination: Push DELIVERED / Bell CREATED do not coordinate; OPEN does", () => {
    const contract = read("lib/platform-promotion-lifecycle/content-visit-contract.ts");
    const tests = read(
      "lib/platform-promotion-lifecycle/__tests__/cross-channel-lifecycle-close.test.ts"
    );
    expect(contract).toMatch(/OPEN|DELIVERED|CREATED/i);
    expect(tests).toMatch(/DELIVERED|CREATED|OPEN|coordinatedEventIds/i);
  });

  it("no new writer / no DB migration in Phase 4 surfaces", () => {
    const ownership = read("lib/admin/promotion-ownership-visibility.ts");
    for (const src of [ownership]) {
      expect(src).not.toMatch(/CREATE TABLE|ALTER TABLE|auto_activate/);
      expect(src).not.toMatch(/createAdminNotificationCampaign\(/);
    }
  });
});
