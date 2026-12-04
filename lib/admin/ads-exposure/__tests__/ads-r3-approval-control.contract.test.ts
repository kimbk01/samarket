import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { describe, expect, it } from "vitest";
import type { AdsActionItem } from "@/lib/admin/ads-control-plane/types";
import { projectFeedRequestToActionItem } from "@/lib/admin/ads-control-plane/project-family-rows";
import { adsWorkspaceMutationConfirmCopy } from "@/lib/admin/ads-exposure/admin-mutation-confirm-copy";
import { filterWorkspaceActionsByMode } from "@/lib/admin/advertising-workspace/resolve-drawer-actions";

function item(partial: Partial<AdsActionItem>): AdsActionItem {
  return {
    id: "feed:1",
    domain: "feed",
    product: "feed_banner_community",
    entity: "application",
    applicantLabel: "회원 abcd1234",
    storeId: null,
    memberId: "u1",
    creativeHint: "https://cdn.example.com/b.png",
    placementHint: "COMMUNITY_HOME",
    amountLabel: null,
    currency: "POINT",
    status: "확인중",
    whyActionable: null,
    paymentLabel: "포인트",
    periodLabel: "9/1–9/7",
    remainingLabel: null,
    exposureLabel: "아직 노출 안 됨",
    eligibility: null,
    ageHours: 1,
    at: "2026-09-07T00:00:00.000Z",
    source: "feed_ad_requests",
    href: "/admin/feed-ad-requests/1",
    statementHref: null,
    financeHref: null,
    memberHref: null,
    title: "가을 배너",
    creativeImageUrl: "https://cdn.example.com/b.png",
    sourceKind: "member",
    ...partial,
  };
}

describe("CUT R3 approval queue inclusion", () => {
  // 마무리 R1: 옛 광고 작업 화면 행 투영(shell-row)은 9단계에서 지운 화면만 써서 삭제 — 그 행 투영 시험 삭제


  it("feed request projector routes to request detail with domain product + creative", () => {
    const row = projectFeedRequestToActionItem({
      id: "req-1",
      user_id: "user-aaaaaaaa",
      status: "pending_review",
      domain: "community",
      product_id: "feed_banner_community_3",
      target_topic_slug: "food",
      placement: "COMMUNITY_HOME",
      created_at: "2026-09-07T00:00:00.000Z",
      creative_image_url: "https://cdn.example.com/c.png",
    });
    expect(row.href).toBe("/admin/advertising/ads/feed_member/req-1?edit=1");
    expect(row.product).toBe("feed_banner_community");
    expect(row.creativeImageUrl).toContain("c.png");
    expect(row.title).toBe("food");
    expect(row.sourceKind).toBe("member");
  });

  it("applications list mode exposes no mutation CTAs (review on detail only)", () => {
    expect(
      filterWorkspaceActionsByMode(["approve", "reject", "request_changes"], "applications")
    ).toEqual([]);
  });

  it("reject/hold confirm requires reason; feed has no hold writer in copy matrix", () => {
    const reject = adsWorkspaceMutationConfirmCopy("reject", true, { family: "feed_banner" });
    expect(reject.reasonRequired).toBe(true);
    expect(reject.reasonLabel).toContain("반려");
    expect(reject.body).toContain("해당 신청");

    const hold = adsWorkspaceMutationConfirmCopy("request_changes", true, {
      family: "delivery_banner",
    });
    expect(hold.reasonRequired).toBe(true);
    expect(hold.confirmLabel).toBe("보류");
    expect(hold.reasonLabel).toBe("보류 사유");

    const approve = adsWorkspaceMutationConfirmCopy("approve", true);
    expect(approve.body).toContain("노출 조건");
  });
});
