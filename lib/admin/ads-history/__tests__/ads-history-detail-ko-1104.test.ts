/**
 * AL-12 — 운영자 등록·이벤트 배포 피드 배너 = 결제 없음 (광고 작업 목록 투영).
 * 마무리 R1: 옛 광고 이력 원장 투영(project-history-timeline)·옛 상품 화면 모델(products-control-model)은 9단계에서 지운
 * route 만 써서 삭제 — AD-129·AD-301~303 시험도 함께 삭제. 남은 화면(광고 콘솔 이력·상품·가격)은 각자 시험이 본다.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 쓰는 코드를 실행한다
import { describe, expect, it } from "vitest";
import {
  projectFeedCampaignToActionItem,
  projectFeedCampaignToExecutionRow,
} from "@/lib/admin/ads-control-plane/project-family-rows";
import type { FeedAdCampaignView } from "@/lib/ads/feed-ad-placement";

const ID = "11111111-1111-4111-8111-111111111111";

describe("AL-12 — 운영자 등록·이벤트 배포 피드 배너 = 결제 없음", () => {
  const base = {
    id: ID,
    name: "x",
    domain: "trade",
    placement: "TRADE_HOME",
    targetCategoryId: null,
    targetTopicSlug: null,
    status: "active",
    priority: 100,
    startAt: null,
    endAt: null,
    destinationType: "internal_page",
    destinationId: "",
    destinationUrl: "",
    slides: [],
  } as unknown as FeedAdCampaignView;

  it("ADMIN_DIRECT → 「결제 없음」 · financeHref null · currency N_A", () => {
    const item = projectFeedCampaignToActionItem({ ...base, source: "ADMIN_DIRECT" });
    expect(item.paymentLabel).toBe("결제 없음");
    expect(item.financeHref).toBeNull();
    expect(item.currency).toBe("N_A");
    expect(projectFeedCampaignToExecutionRow({ ...base, source: "ADMIN_DIRECT" })?.currency).toBe("N_A");
  });

  it("회원 신청 캠페인(MEMBER_REQUESTED)은 포인트 결제 · 포인트 원장 링크 유지", () => {
    const item = projectFeedCampaignToActionItem({ ...base, source: "MEMBER_REQUESTED" });
    expect(item.paymentLabel).not.toBe("결제 없음");
    expect(item.financeHref).toBe("/admin/finance#point");
    expect(item.currency).toBe("POINT");
  });
});
