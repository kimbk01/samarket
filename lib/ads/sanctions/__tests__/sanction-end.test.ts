/**
 * 제재 종료 `sanctionEndAd` — 종류별로 기존 종료 함수를 **환급 0 귀책**으로 부르는지 · 제재 종료 기록 · 광고주 알림.
 * (impl-spec §6: 상위노출 fault member · 피드 fault member · 배달 fault owner · 팝업 상태 ended · 사장님 팝업 새 RPC owner)
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/admin/trade-admin/trade-promotion-admin", () => ({
  runTradePromotionAction: vi.fn(async () => ({ ok: true, data: { refund_points: 0 } })),
}));
vi.mock("@/lib/admin/community-admin/community-promotion-order-action", () => ({
  runCommunityPromotionOrderAction: vi.fn(async () => ({ ok: true, body: { ok: true, refundPoints: 0 } })),
}));
vi.mock("@/lib/ads/admin-feed-ad-lifecycle", () => ({
  FEED_AD_PUBLIC_REASON_MAX: 120,
  adminEndFeedAd: vi.fn(async () => ({ ok: true, refund_points: 0 })),
}));
vi.mock("@/lib/admin/advertising-workspace/feed-ad-admin-actions", () => ({
  resolveFeedAdTarget: vi.fn(async (_sb: unknown, id: string) => ({
    requestId: id,
    campaignId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    requestStatus: "approved",
  })),
}));
vi.mock("@/lib/platform-popup/admin-transitions", () => ({
  transitionPlatformPopupCampaign: vi.fn(async () => ({ ok: true, status: "ended", approvalStatus: "approved" })),
}));
vi.mock("@/lib/ads/sanctions/sanction-notify", () => ({
  safeNotifyOwnerAdSanctionEnd: vi.fn(async () => true),
}));
vi.mock("@/lib/notifications/notification-user-language", () => ({
  loadNotificationUserLanguage: vi.fn(async () => "en"),
}));

import { runTradePromotionAction } from "@/lib/admin/trade-admin/trade-promotion-admin";
import { runCommunityPromotionOrderAction } from "@/lib/admin/community-admin/community-promotion-order-action";
import { adminEndFeedAd } from "@/lib/ads/admin-feed-ad-lifecycle";
import { transitionPlatformPopupCampaign } from "@/lib/platform-popup/admin-transitions";
import { safeNotifyOwnerAdSanctionEnd } from "@/lib/ads/sanctions/sanction-notify";
import { sanctionEndAd } from "@/lib/ads/sanctions/sanction-end";
import { createFakeSb, type FakeQuery, type FakeResult } from "./fake-sb";

const AD = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ADMIN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OWNER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const STORE = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const REPORT = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const CAMPAIGN = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function sbWith(tables: Record<string, (q: FakeQuery) => FakeResult>, rpcOverride?: Record<string, FakeResult>) {
  return createFakeSb({
    tables,
    rpc: (fn) =>
      rpcOverride?.[fn] ??
      (fn === "admin_ad_sanction_record"
        ? { data: { ok: true, event_id: "evt-1", report_updated: true }, error: null }
        : { data: { ok: true, refund_amount: 0 }, error: null }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("sanctionEndAd — 입력 검사", () => {
  it("제재 대상이 아닌 종류·사유 코드·id 는 거부 (아무 종료 함수도 부르지 않음)", async () => {
    const { sb, rpcCalls } = sbWith({});
    expect(await sanctionEndAd({ sb, kind: "intro", id: AD, adminId: ADMIN, reasonCode: "false_ad" })).toMatchObject({
      ok: false,
      error: "sanction_not_supported",
    });
    expect(await sanctionEndAd({ sb, kind: "trade_promotion", id: AD, adminId: ADMIN, reasonCode: "spam" })).toMatchObject({
      ok: false,
      error: "invalid_reason_code",
    });
    expect(await sanctionEndAd({ sb, kind: "trade_promotion", id: "x", adminId: ADMIN, reasonCode: "other" })).toMatchObject({
      ok: false,
      httpStatus: 404,
    });
    expect(runTradePromotionAction).not.toHaveBeenCalled();
    expect(rpcCalls).toHaveLength(0);
  });
});

describe("sanctionEndAd — 종류별 종료 함수 · 환급 0 귀책", () => {
  it("상위노출(마켓) = runTradePromotionAction end · fault member · 사유 코드 sanction_* · 광고주 언어 사유", async () => {
    const { sb, rpcCalls } = sbWith({
      point_promotion_orders: () => ({ data: { id: AD, domain: "trade", user_id: OWNER }, error: null }),
    });
    const res = await sanctionEndAd({
      sb,
      kind: "trade_promotion",
      id: AD,
      adminId: ADMIN,
      reasonCode: "false_ad",
      memo: "internal",
      reportId: REPORT,
    });
    expect(res).toMatchObject({ ok: true, kind: "trade_promotion", eventId: "evt-1", refundAmount: 0, reportUpdated: true });
    expect(runTradePromotionAction).toHaveBeenCalledWith(sb, {
      orderId: AD,
      actorId: ADMIN,
      action: "end",
      reason: "Policy violation: False ad",
      fault: "member",
      reasonCode: "sanction_false_ad",
    });
    expect(rpcCalls.at(-1)).toEqual({
      fn: "admin_ad_sanction_record",
      args: {
        p_ad_kind: "trade_promotion",
        p_ad_id: AD,
        p_reason_code: "false_ad",
        p_memo: "internal",
        p_admin: ADMIN,
        p_report_id: REPORT,
        p_refund_amount: 0,
      },
    });
  });

  it("상위노출 종류가 주문 도메인과 다르면 409 kind_mismatch", async () => {
    const { sb } = sbWith({
      point_promotion_orders: () => ({ data: { id: AD, domain: "trade", user_id: OWNER }, error: null }),
    });
    expect(
      await sanctionEndAd({ sb, kind: "community_promotion", id: AD, adminId: ADMIN, reasonCode: "other" })
    ).toMatchObject({ ok: false, error: "kind_mismatch" });
    expect(runCommunityPromotionOrderAction).not.toHaveBeenCalled();
  });

  it("상위노출(정보공유) = runCommunityPromotionOrderAction end · fault member", async () => {
    const { sb } = sbWith({
      point_promotion_orders: () => ({ data: { id: AD, domain: "community", user_id: OWNER }, error: null }),
    });
    await sanctionEndAd({ sb, kind: "community_promotion", id: AD, adminId: ADMIN, reasonCode: "copyright" });
    expect(runCommunityPromotionOrderAction).toHaveBeenCalledWith(
      sb,
      null,
      expect.objectContaining({ orderId: AD, action: "end", fault: "member", reasonCode: "sanction_copyright" })
    );
  });

  it("피드 배너 = adminEndFeedAd · fault member · 화면 sanction_end", async () => {
    const { sb } = sbWith({
      feed_ad_requests: () => ({ data: { user_id: OWNER }, error: null }),
    });
    const res = await sanctionEndAd({ sb, kind: "feed_member", id: AD, adminId: ADMIN, reasonCode: "report_accumulated" });
    expect(res).toMatchObject({ ok: true, notified: true });
    expect(adminEndFeedAd).toHaveBeenCalledWith(
      sb,
      expect.objectContaining({
        campaignId: CAMPAIGN,
        adminUserId: ADMIN,
        fault: "member",
        publicReason: "Policy violation: Many reports",
        screen: "sanction_end",
      })
    );
  });

  it("DIPICK 배너 = admin_delivery_ad_end_with_refund · fault owner · 사장님 알림", async () => {
    const { sb, rpcCalls } = sbWith({
      store_banner_ad_campaigns: () => ({ data: { id: AD, owner_user_id: OWNER, store_id: STORE }, error: null }),
    });
    const res = await sanctionEndAd({ sb, kind: "delivery_banner", id: AD, adminId: ADMIN, reasonCode: "banned_category" });
    expect(res).toMatchObject({ ok: true, refundAmount: 0, notified: true });
    const end = rpcCalls.find((c) => c.fn === "admin_delivery_ad_end_with_refund");
    expect(end?.args).toMatchObject({ p_campaign_id: AD, p_admin_id: ADMIN, p_fault: "owner", p_preview: false });
    expect(safeNotifyOwnerAdSanctionEnd).toHaveBeenCalledWith(sb, {
      ownerUserId: OWNER,
      storeId: STORE,
      adKind: "delivery_banner",
      adId: AD,
      reasonCode: "banned_category",
    });
  });

  it("DIPICK 매장 홍보는 store_paid_ad_campaigns 에서 찾고 없으면 404 (종료 함수 부르지 않음)", async () => {
    const { sb, rpcCalls } = sbWith({ store_paid_ad_campaigns: () => ({ data: null, error: null }) });
    expect(
      await sanctionEndAd({ sb, kind: "delivery_sponsored", id: AD, adminId: ADMIN, reasonCode: "other" })
    ).toMatchObject({ ok: false, httpStatus: 404 });
    expect(rpcCalls).toHaveLength(0);
  });

  it("사장님 팝업 = admin_platform_popup_owner_end_with_refund · fault owner · 신청 id 로 와도 캠페인을 찾는다", async () => {
    const { sb, rpcCalls } = sbWith({
      platform_popup_campaigns: (q) =>
        q.filters.some(([, c]) => c === "owner_request_id") ? { data: null, error: null } : { data: null, error: null },
      platform_popup_owner_requests: () => ({
        data: { id: AD, owner_user_id: OWNER, store_id: STORE, admin_campaign_id: CAMPAIGN },
        error: null,
      }),
    });
    const res = await sanctionEndAd({ sb, kind: "popup_owner", id: AD, adminId: ADMIN, reasonCode: "false_ad" });
    expect(res).toMatchObject({ ok: true });
    const end = rpcCalls.find((c) => c.fn === "admin_platform_popup_owner_end_with_refund");
    expect(end?.args).toMatchObject({ p_campaign_id: CAMPAIGN, p_admin: ADMIN, p_fault: "owner", p_preview: false });
    expect(safeNotifyOwnerAdSanctionEnd).toHaveBeenCalledWith(sb, expect.objectContaining({ ownerUserId: OWNER, adKind: "popup_owner" }));
  });

  it("운영 팝업·당겨서 새로고침 = 상태 ended (광고주 없음 → 알림 없음)", async () => {
    const { sb } = sbWith({
      platform_popup_campaigns: () => ({
        data: { id: AD, presentation_type: "ptr_reveal", owner_store_id: null, owner_request_id: null },
        error: null,
      }),
    });
    const res = await sanctionEndAd({ sb, kind: "ptr", id: AD, adminId: ADMIN, reasonCode: "other" });
    expect(res).toMatchObject({ ok: true, notified: false });
    expect(transitionPlatformPopupCampaign).toHaveBeenCalledWith(
      sb,
      expect.objectContaining({ campaignId: AD, actorRole: "admin", nextStatus: "ended" })
    );
    expect(
      await sanctionEndAd({ sb, kind: "popup_admin", id: AD, adminId: ADMIN, reasonCode: "other" })
    ).toMatchObject({ ok: false, error: "kind_mismatch" });
  });
});

describe("sanctionEndAd — 실패·기록", () => {
  it("종료 함수가 실패하면 기록·알림 없이 그 오류를 돌려준다", async () => {
    vi.mocked(runTradePromotionAction).mockResolvedValueOnce({ ok: false, error: "not_active", httpStatus: 409 });
    const { sb, rpcCalls } = sbWith({
      point_promotion_orders: () => ({ data: { id: AD, domain: "trade", user_id: OWNER }, error: null }),
    });
    expect(await sanctionEndAd({ sb, kind: "trade_promotion", id: AD, adminId: ADMIN, reasonCode: "other" })).toEqual({
      ok: false,
      error: "not_active",
      httpStatus: 409,
    });
    expect(rpcCalls.some((c) => c.fn === "admin_ad_sanction_record")).toBe(false);
  });

  it("종료는 됐는데 기록이 실패하면 ok + recordFailed (종료를 숨기지 않는다)", async () => {
    const { sb } = sbWith(
      { store_banner_ad_campaigns: () => ({ data: { id: AD, owner_user_id: OWNER, store_id: STORE }, error: null }) },
      { admin_ad_sanction_record: { data: null, error: { message: "missing", code: "PGRST202" } } }
    );
    expect(
      await sanctionEndAd({ sb, kind: "delivery_banner", id: AD, adminId: ADMIN, reasonCode: "other" })
    ).toMatchObject({ ok: true, eventId: null, recordFailed: true });
  });
});
