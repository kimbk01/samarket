/**
 * 계정 정지 연동 — 회원 정지 → 회원 광고(상위노출·피드 배너), 매장 운영 중지·비노출 → 매장 광고(DIPICK·사장님 팝업) 일시중지.
 * 기존 일시중지 함수만 부르고, 운영 광고(DIBAY_FIRST_PARTY)·삭제 표시 광고는 건드리지 않는다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/promotion/admin-boost-lifecycle", () => ({
  applyBoostLifecycle: vi.fn(async () => ({ ok: true, orderId: "x", orderStatus: "paused", endAt: null })),
}));
vi.mock("@/lib/ads/admin-feed-ad-lifecycle", () => ({
  adminPauseFeedAd: vi.fn(async () => ({ ok: true, status: "paused" })),
}));
vi.mock("@/lib/stores/advertising/admin-delivery-ad-writer", () => ({
  adminTransitionDeliveryAdCampaign: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/platform-popup/admin-transitions", () => ({
  transitionPlatformPopupCampaign: vi.fn(async () => ({ ok: true, status: "paused", approvalStatus: "approved" })),
}));

import { applyBoostLifecycle } from "@/lib/promotion/admin-boost-lifecycle";
import { adminPauseFeedAd } from "@/lib/ads/admin-feed-ad-lifecycle";
import { adminTransitionDeliveryAdCampaign } from "@/lib/stores/advertising/admin-delivery-ad-writer";
import { transitionPlatformPopupCampaign } from "@/lib/platform-popup/admin-transitions";
import { safePauseAdvertiserRunningAds } from "@/lib/ads/sanctions/pause-advertiser-ads";
import { createFakeSb } from "./fake-sb";

const MEMBER = "11111111-1111-4111-8111-111111111111";
const STORE = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";

beforeEach(() => vi.clearAllMocks());

describe("safePauseAdvertiserRunningAds", () => {
  it("회원 정지: 노출 중 상위노출(거래·정보공유) + 회원 피드 배너를 일시중지", async () => {
    const { sb } = createFakeSb({
      tables: {
        point_promotion_orders: () => ({
          data: [
            { id: "o-trade", domain: "trade", order_status: "active", end_at: "2099-01-01T00:00:00Z", deleted_at: null },
            { id: "o-comm", domain: "community", order_status: "active", end_at: null, deleted_at: null },
            { id: "o-old", domain: "trade", order_status: "active", end_at: "2000-01-01T00:00:00Z", deleted_at: null },
            { id: "o-del", domain: "trade", order_status: "active", end_at: null, deleted_at: "2026-01-01T00:00:00Z" },
          ],
          error: null,
        }),
        feed_ad_requests: () => ({ data: [{ id: "r1", campaign_id: "c1" }], error: null }),
        feed_ad_campaigns: () => ({ data: [{ id: "c1", status: "active", deleted_at: null }], error: null }),
      },
    });
    const res = await safePauseAdvertiserRunningAds(sb, { memberId: MEMBER, actorId: ADMIN, reason: "abuse" });
    expect(res.paused).toEqual([
      { kind: "trade_promotion", id: "o-trade" },
      { kind: "community_promotion", id: "o-comm" },
      { kind: "feed_member", id: "c1" },
    ]);
    expect(applyBoostLifecycle).toHaveBeenCalledWith(sb, {
      orderId: "o-comm",
      domain: "community",
      action: "pause",
      adminUserId: ADMIN,
      reason: "abuse",
    });
    expect(adminPauseFeedAd).toHaveBeenCalledWith(
      sb,
      expect.objectContaining({ campaignId: "c1", adminUserId: ADMIN, publicReason: null, internalReason: "abuse" })
    );
    expect(adminTransitionDeliveryAdCampaign).not.toHaveBeenCalled();
  });

  it("매장 중지: 사장님 결제 DIPICK 광고 + 사장님 팝업만 일시중지 (운영 배너 제외)", async () => {
    const { sb } = createFakeSb({
      tables: {
        store_banner_ad_campaigns: () => ({
          data: [
            { id: "b1", lifecycle_status: "ACTIVE", updated_at: "u1", campaign_source: "OWNER_PAID", deleted_at: null },
            { id: "b2", lifecycle_status: "ACTIVE", updated_at: "u2", campaign_source: "DIBAY_FIRST_PARTY", deleted_at: null },
          ],
          error: null,
        }),
        store_paid_ad_campaigns: () => ({
          data: [{ id: "s1", lifecycle_status: "ACTIVE", updated_at: "u3", campaign_source: null, deleted_at: null }],
          error: null,
        }),
        platform_popup_campaigns: () => ({ data: [{ id: "p1", status: "active", deleted_at: null }], error: null }),
      },
    });
    const res = await safePauseAdvertiserRunningAds(sb, { storeIds: [STORE], actorId: ADMIN, reason: null });
    expect(res.paused).toEqual([
      { kind: "delivery_banner", id: "b1" },
      { kind: "delivery_sponsored", id: "s1" },
      { kind: "popup_owner", id: "p1" },
    ]);
    expect(adminTransitionDeliveryAdCampaign).toHaveBeenCalledWith(
      sb,
      expect.objectContaining({
        productKind: "banner",
        campaignId: "b1",
        action: "pause",
        expectedLifecycle: "ACTIVE",
        expectedUpdatedAt: "u1",
        reason: "store_hidden",
      })
    );
    expect(transitionPlatformPopupCampaign).toHaveBeenCalledWith(
      sb,
      expect.objectContaining({ campaignId: "p1", actorRole: "admin", nextStatus: "paused" })
    );
    expect(applyBoostLifecycle).not.toHaveBeenCalled();
  });

  it("일시중지 실패는 failed 로 남기고 나머지를 계속한다 · 관리자 id 없으면 아무것도 안 함", async () => {
    vi.mocked(applyBoostLifecycle).mockResolvedValueOnce({ ok: false, error: "not_active", httpStatus: 409 });
    const { sb } = createFakeSb({
      tables: {
        point_promotion_orders: () => ({
          data: [
            { id: "o1", domain: "trade", end_at: null, deleted_at: null },
            { id: "o2", domain: "trade", end_at: null, deleted_at: null },
          ],
          error: null,
        }),
      },
    });
    const res = await safePauseAdvertiserRunningAds(sb, { memberId: MEMBER, actorId: ADMIN, reason: "x" });
    expect(res.failed).toEqual([{ kind: "trade_promotion", id: "o1", error: "not_active" }]);
    expect(res.paused).toEqual([{ kind: "trade_promotion", id: "o2" }]);

    const none = await safePauseAdvertiserRunningAds(sb, { memberId: MEMBER, actorId: null });
    expect(none).toEqual({ paused: [], failed: [] });
  });
  it("회원 정지(includeMemberOwnedStores): 그 회원 소유 매장의 DIPICK 광고·사장님 팝업도 일시중지", async () => {
    const { sb, queries } = createFakeSb({
      tables: {
        stores: () => ({ data: [{ id: STORE }], error: null }),
        store_banner_ad_campaigns: () => ({
          data: [{ id: "b1", lifecycle_status: "ACTIVE", updated_at: "u1", campaign_source: "OWNER_PAID", deleted_at: null }],
          error: null,
        }),
        platform_popup_campaigns: () => ({ data: [{ id: "p1", status: "active", deleted_at: null }], error: null }),
      },
    });
    const res = await safePauseAdvertiserRunningAds(sb, {
      memberId: MEMBER,
      includeMemberOwnedStores: true,
      actorId: ADMIN,
      reason: "abuse",
    });
    expect(res.paused).toEqual([
      { kind: "delivery_banner", id: "b1" },
      { kind: "popup_owner", id: "p1" },
    ]);
    const storesQ = queries.find((q) => q.table === "stores");
    expect(storesQ?.filters).toContainEqual(["eq", "owner_user_id", MEMBER]);
    const bannerQ = queries.find((q) => q.table === "store_banner_ad_campaigns");
    expect(bannerQ?.filters).toContainEqual(["in", "store_id", [STORE]]);
  });

  it("묶음은 동시에 시작한다 (한 묶음이 느려도 다른 묶음 조치가 먼저 나간다)", async () => {
    let releasePromo: () => void = () => {};
    vi.mocked(applyBoostLifecycle).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releasePromo = () => resolve({ ok: true, orderId: "o1", orderStatus: "paused", endAt: null } as never);
        })
    );
    const { sb } = createFakeSb({
      tables: {
        point_promotion_orders: () => ({
          data: [{ id: "o1", domain: "trade", order_status: "active", end_at: null, deleted_at: null }],
          error: null,
        }),
        feed_ad_requests: () => ({ data: [{ id: "r1", campaign_id: "c1" }], error: null }),
        feed_ad_campaigns: () => ({ data: [{ id: "c1", status: "active", deleted_at: null }], error: null }),
      },
    });
    const pending = safePauseAdvertiserRunningAds(sb, { memberId: MEMBER, actorId: ADMIN, reason: "abuse" });
    await vi.waitFor(() => expect(adminPauseFeedAd).toHaveBeenCalledTimes(1));
    releasePromo();
    const res = await pending;
    expect(res.paused).toEqual([
      { kind: "trade_promotion", id: "o1" },
      { kind: "feed_member", id: "c1" },
    ]);
  });
});
