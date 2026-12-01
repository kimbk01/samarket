import { describe, expect, it } from "vitest";
import {
  FEED_AD_COMMUNITY_WIDE_SWITCH_RATIO,
  feedAdCommunityCardHeightForViewport,
  feedAdCommunityCreativeKindForCell,
  feedAdCommunityCreativePairComplete,
  feedAdCommunityGridCell,
  feedAdCommunityImageForCell,
  feedAdCommunityPreviewCells,
  feedAdCommunitySlidesPairError,
} from "@/lib/ads/feed-ad-community-card";
import { feedAdCampaignPeriodError } from "@/lib/ads/feed-ad-period";
import { parseFeedAdUploadCreativeKind, validateFeedAdUploadGeometry } from "@/lib/ads/feed-ad-upload-geometry";
import { planFeedAdCampaignPatch } from "@/lib/ads/update-feed-ad-campaign";
import { planBannerDistributionAdapter } from "@/lib/platform-promotion-distribution/adapters";

/** 2026-11-30 로컬 1px 실측(운영 origin/main 5a5428650) — 글 목록 폭 → 열·칸 폭 */
const MEASURED: Array<[number, number, number]> = [
  [320, 1, 288],
  [375, 1, 343],
  [430, 1, 398],
  [744, 1, 712],
  [755, 1, 723],
  [756, 2, 358],
  [820, 2, 390],
  [1024, 2, 492],
  [1108, 2, 534],
  [1121, 2, 540.5],
  [1122, 3, 358],
  [1368, 3, 440],
  [1831, 3, 594.3],
  [2471, 3, 807.7],
  [3751, 3, 1234.3],
];

describe("라운지 배너 = 글 카드 1칸", () => {
  it.each(MEASURED)("글 목록 폭 %i → %i열 · 칸 %f (실측과 같음)", (w, cols, cell) => {
    const r = feedAdCommunityGridCell(w);
    expect(r.columns).toBe(cols);
    expect(r.cellWidth).toBeCloseTo(cell, 0);
  });

  it("글 카드 높이 165 / 173 / 181 (화면 폭 640·768 경계)", () => {
    expect(feedAdCommunityCardHeightForViewport(639)).toBe(165);
    expect(feedAdCommunityCardHeightForViewport(640)).toBe(173);
    expect(feedAdCommunityCardHeightForViewport(767)).toBe(173);
    expect(feedAdCommunityCardHeightForViewport(768)).toBe(181);
  });

  it("칸 비율 2.75 초과면 와이드형", () => {
    expect(FEED_AD_COMMUNITY_WIDE_SWITCH_RATIO).toBe(2.75);
    expect(feedAdCommunityCreativeKindForCell(343, 165)).toBe("mobile");
    expect(feedAdCommunityCreativeKindForCell(492, 181)).toBe("mobile");
    expect(feedAdCommunityCreativeKindForCell(510, 181)).toBe("wide");
    expect(feedAdCommunityCreativeKindForCell(712, 173)).toBe("wide");
    expect(feedAdCommunityCreativeKindForCell(0, 0)).toBe("mobile");
  });

  it("넓은 그림이 없으면 2:1 그림(안전 띠 자르기)으로 그린다 — v4 §4", () => {
    expect(feedAdCommunityImageForCell({ imageUrl: "m", imageUrlWide: "w" }, 712, 173)).toMatchObject({ url: "w", kind: "wide" });
    expect(feedAdCommunityImageForCell({ imageUrl: "m", imageUrlWide: "" }, 712, 173)).toMatchObject({
      url: "m",
      kind: "mobile",
      source: "main_band",
    });
    expect(feedAdCommunityImageForCell({ imageUrl: "m", imageUrlWide: "w" }, 343, 165)).toMatchObject({
      url: "m",
      kind: "mobile",
      source: "main",
    });
  });

  it("v4 §4: 필수 = 2:1 한 장 (넓은 그림은 선택)", () => {
    expect(feedAdCommunityCreativePairComplete({ imageUrl: "a", imageUrlWide: "b" })).toBe(true);
    expect(feedAdCommunityCreativePairComplete({ imageUrl: "a", imageUrlWide: " " })).toBe(true);
    expect(feedAdCommunityCreativePairComplete({ imageUrl: "", imageUrlWide: "b" })).toBe(false);
  });

  it("기기별 미리보기 — 설계 §2 표와 같은 칸·그림 종류", () => {
    const byId = Object.fromEntries(feedAdCommunityPreviewCells().map((c) => [c.id, c]));
    expect(byId["phone-375"]).toMatchObject({ columns: 1, cellHeight: 165, kind: "mobile" });
    expect(Math.round(byId["phone-375"]!.cellWidth)).toBe(343);
    expect(byId["ipad-mini-portrait-744"]).toMatchObject({ columns: 1, cellHeight: 173, kind: "wide" });
    expect(byId["ipad-portrait-820"]).toMatchObject({ columns: 2, cellHeight: 181, kind: "mobile" });
    expect(byId["ipad-air-landscape-1180"]).toMatchObject({ columns: 2, kind: "wide" });
    expect(byId["ipad-pro11-landscape-1194"]).toMatchObject({ columns: 3, kind: "mobile" });
    expect(byId["mac-1440"]).toMatchObject({ columns: 3, kind: "mobile" });
    expect(Math.round(byId["mac-1440"]!.cellWidth)).toBe(440);
    expect(byId["mac-1728"]).toMatchObject({ kind: "wide" });
    expect(byId["windows-1920"]).toMatchObject({ kind: "wide" });
    expect(Math.round(byId["windows-2560"]!.cellWidth)).toBe(808);
  });
});


describe("라운지 배너 그림 2종 — 등록·수정·이벤트 공용 검사", () => {
  it("라운지는 넓은 그림만 있고 2:1 이 없으면 거부 · 2:1 만 있으면 통과(v4 §4) · 거래는 검사 안 함", () => {
    expect(feedAdCommunitySlidesPairError("community", [{ imageUrl: "m", imageUrlWide: "w" }])).toBeNull();
    expect(feedAdCommunitySlidesPairError("community", [{ imageUrl: "m" }])).toBeNull();
    expect(feedAdCommunitySlidesPairError("community", [{ imageUrl: "", imageUrlWide: "w" }])).toBe("community_creative_pair_required");
    expect(feedAdCommunitySlidesPairError("community", [{ imageUrl: "", imageUrlWide: "" }])).toBeNull();
    expect(feedAdCommunitySlidesPairError("trade", [{ imageUrl: "m" }])).toBeNull();
  });

  it("업로드 종류별 비율·최소 크기", () => {
    expect(parseFeedAdUploadCreativeKind("wide")).toBe("wide");
    expect(parseFeedAdUploadCreativeKind("x")).toBe("standard");
    expect(validateFeedAdUploadGeometry({ width: 1200, height: 600 }, "mobile")).toEqual({ ok: true });
    expect(validateFeedAdUploadGeometry({ width: 1200, height: 400 }, "mobile")).toEqual({ ok: false, error: "aspect_mismatch" });
    expect(validateFeedAdUploadGeometry({ width: 1000, height: 500 }, "mobile")).toEqual({ ok: false, error: "below_min_pixels" });
    expect(validateFeedAdUploadGeometry({ width: 2000, height: 556 }, "wide")).toEqual({ ok: true });
    expect(validateFeedAdUploadGeometry({ width: 1200, height: 333 }, "wide")).toEqual({ ok: false, error: "below_min_pixels" });
    expect(validateFeedAdUploadGeometry({ width: 2000, height: 1000 }, "wide")).toEqual({ ok: false, error: "aspect_mismatch" });
    // 거래(기본)는 예전 그대로 3:1
    expect(validateFeedAdUploadGeometry({ width: 1200, height: 400 })).toEqual({ ok: true });
  });

  it("수정도 라운지는 2:1 필수(넓은 그림 선택 — v4 §4) · 와이드형 칸 저장", () => {
    const before = { status: "active" as const, source: "ADMIN_DIRECT" as const, domain: "community", endAt: "2099-01-01T00:00:00Z" };
    expect(planFeedAdCampaignPatch(before, { slides: [{ sortOrder: 1, imageUrl: "", imageUrlWide: "w" }] })).toMatchObject({
      ok: false,
      error: "community_creative_pair_required",
    });
    expect(planFeedAdCampaignPatch(before, { slides: [{ sortOrder: 1, imageUrl: "m" }] })).toMatchObject({ ok: true });
    const ok = planFeedAdCampaignPatch(before, { slides: [{ sortOrder: 1, imageUrl: "m", imageUrlWide: "w" }] });
    expect(ok.ok && ok.slides[0]).toMatchObject({ image_url: "m", image_url_wide: "w" });
    const trade = planFeedAdCampaignPatch({ ...before, domain: "trade" }, { slides: [{ sortOrder: 1, imageUrl: "m" }] });
    expect(trade.ok && trade.slides[0]).not.toHaveProperty("image_url_wide");
  });

  it("이벤트 라운지 인라인 배너도 2종 필수", () => {
    const base = { eventId: "e1", eventTitle: "이벤트", enabled: true };
    expect(planBannerDistributionAdapter({ ...base, config: { placement: "COMMUNITY_HOME", imageUrl: "m" } })).toEqual({
      ok: false,
      error: "community_creative_pair_required",
    });
    const ok = planBannerDistributionAdapter({ ...base, config: { placement: "COMMUNITY_HOME", imageUrl: "m", imageUrlWide: "w" } });
    expect(ok.ok && ok.value.imageUrlWide).toBe("w");
    const trade = planBannerDistributionAdapter({ ...base, config: { placement: "TRADE_HOME", imageUrl: "m", imageUrlWide: "w" } });
    expect(trade.ok && trade.value.imageUrlWide).toBe("");
  });
});

describe("피드 배너 기간 검사 (2026-11-30 결함: 등록은 검사 없음)", () => {
  it("종료 비움 · 역순 · 바로 진행 등록 종료 필수", () => {
    expect(feedAdCampaignPeriodError({ startAt: null, endAt: null })).toBeNull();
    expect(feedAdCampaignPeriodError({ startAt: null, endAt: null, requireEnd: true })).toBe("end_at_required");
    expect(feedAdCampaignPeriodError({ startAt: "2026-12-02T00:00:00Z", endAt: "2026-12-01T00:00:00Z" })).toBe("invalid_period");
    expect(feedAdCampaignPeriodError({ startAt: "2026-12-01T00:00:00Z", endAt: "2026-12-01T00:00:00Z" })).toBe("invalid_period");
    expect(feedAdCampaignPeriodError({ startAt: "2026-12-01T00:00:00Z", endAt: "2027-01-31T15:59:00Z", requireEnd: true })).toBeNull();
    expect(feedAdCampaignPeriodError({ endAt: "nope" })).toBe("invalid_period");
  });

  it("수정도 같은 함수 — 진행 중 라운지 광고의 종료를 지우면 거부 (정보공유만 · 설계 §6 2026-12-01)", () => {
    const before = {
      status: "active" as const,
      source: "ADMIN_DIRECT" as const,
      endAt: "2099-01-01T00:00:00Z",
      domain: "community",
    };
    expect(planFeedAdCampaignPatch(before, { endAt: null })).toMatchObject({ ok: false, error: "end_at_required" });
    // 예전부터 종료 없는 진행 광고는 이름·기간 다른 칸 수정이 막히지 않는다 (검토 지적 2)
    const noEnd = { status: "active" as const, source: "ADMIN_DIRECT" as const, endAt: null, domain: "community" };
    expect(planFeedAdCampaignPatch(noEnd, { name: "새 이름", startAt: null, endAt: null }).ok).toBe(true);
  });

  it("마켓 수정은 PR #742 전 동작 — 종료를 지워도 막지 않고, 종료 ≤ 시작만 거부", () => {
    const trade = { status: "active" as const, source: "ADMIN_DIRECT" as const, endAt: "2099-01-01T00:00:00Z", domain: "trade" };
    expect(planFeedAdCampaignPatch(trade, { endAt: null }).ok).toBe(true);
    expect(
      planFeedAdCampaignPatch(trade, { startAt: "2099-02-01T00:00:00Z", endAt: "2099-01-01T00:00:00Z" })
    ).toMatchObject({ ok: false, error: "invalid_period" });
  });
});
