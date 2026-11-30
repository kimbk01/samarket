import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { projectLoungeSlots } from "@/lib/ads/feed-ad-lounge-slots";
import { feedAdProductMatchesPlacement } from "@/lib/ads/feed-ad-products";
import type { FeedAdCampaignView } from "@/lib/ads/feed-ad-placement";

const NOW = Date.parse("2026-12-01T04:00:00Z");
const camp = (id: string, placement: "COMMUNITY_HOME" | "COMMUNITY_TOPIC", topic: string | null = null): FeedAdCampaignView =>
  ({
    id,
    name: id,
    domain: "community",
    placement,
    targetCategoryId: null,
    targetTopicSlug: topic,
    status: "active",
    priority: 100,
    startAt: null,
    endAt: "2026-12-31T00:00:00Z",
    destinationType: "internal_page",
    destinationId: "",
    destinationUrl: "/philife",
    source: "ADMIN_DIRECT",
    requestId: null,
    slides: [
      {
        id: `${id}-s`,
        sortOrder: 1,
        imageUrl: "https://cdn.example.com/m.png",
        imageUrlWide: "https://cdn.example.com/w.png",
        altText: "",
        headline: "",
        description: "",
        ctaLabel: "",
        destinationType: null,
        destinationId: "",
        destinationUrl: "",
      },
    ],
  }) as FeedAdCampaignView;

const topics = [
  { slug: "food", name: "맛집", name_en: "Food", sort_order: 2 },
  { slug: "golf", name: "골프", name_en: "Golf", sort_order: 3 },
  { slug: "recommended", name: "추천", name_en: "Recommended", sort_order: 1 },
];

describe("어드민 라운지 배너 자리 (설계 §3·§4)", () => {
  const campaigns = [camp("H1", "COMMUNITY_HOME"), camp("H2", "COMMUNITY_HOME"), camp("F1", "COMMUNITY_TOPIC", "food")];

  it("전체·추천 = 전체 배너만 · 주제 = 그 주제 + 전체 배너 · 추천 칩은 주제 목록에서 뺌", () => {
    const m = projectLoungeSlots({ campaigns, topics, settings: [], impressions: new Map(), nowMs: NOW });
    expect(m.surfaces.map((s) => s.key)).toEqual(["all", "recommend", "topic:food", "topic:golf"]);
    const ids = (k: string) => m.surfaces.find((s) => s.key === k)!.ads.map((a) => a.id).sort();
    expect(ids("all")).toEqual(["H1", "H2"]);
    expect(ids("recommend")).toEqual(["H1", "H2"]);
    expect(ids("topic:food")).toEqual(["F1", "H1", "H2"]);
    expect(ids("topic:golf")).toEqual(["H1", "H2"]);
  });

  it("상한 기본 9·6 · 주제별 설정 · 사용 수는 그 풀 기준", () => {
    const m = projectLoungeSlots({
      campaigns,
      topics,
      settings: [{ placement: "COMMUNITY_TOPIC", target: "food", capacity: 4 }],
      impressions: new Map(),
      nowMs: NOW,
    });
    const all = m.surfaces.find((s) => s.key === "all")!;
    const food = m.surfaces.find((s) => s.key === "topic:food")!;
    const golf = m.surfaces.find((s) => s.key === "topic:golf")!;
    expect([all.used, all.capacity]).toEqual([2, 9]);
    expect([food.used, food.capacity, food.capacityOverridden]).toEqual([1, 4, true]);
    expect([golf.used, golf.capacity, golf.capacityOverridden]).toEqual([0, 6, false]);
    expect(m.capacity).toEqual({ allBase: 9, topicBase: 6, topicOverrides: { food: 4 } });
  });

  it("공정성: 전체·추천 화면에서 기대 몫 ±30% 넘으면 경고 (노출 30 이상 · 위치별 기록)", () => {
    const m = projectLoungeSlots({
      campaigns,
      topics,
      settings: [],
      impressions: new Map([
        ["H1|COMMUNITY_HOME", { today: 30, yesterday: 10 }],
        ["H2|COMMUNITY_HOME", { today: 5, yesterday: 5 }],
        // 주제 화면 기록은 전체 화면 몫에 섞이지 않는다
        ["H2|COMMUNITY_TOPIC", { today: 500, yesterday: 0 }],
      ]),
      nowMs: NOW,
    });
    const all = m.surfaces.find((s) => s.key === "all")!;
    const h1 = all.ads.find((a) => a.id === "H1")!;
    expect(h1.share).toBeCloseTo(0.8);
    expect(h1.fairnessWarning).toBe(true);
    // 주제 화면 = 수만 보여 주고 경고 없음
    const food = m.surfaces.find((s) => s.key === "topic:food")!;
    expect(food.fairnessJudged).toBe(false);
    expect(food.ads.every((a) => !a.fairnessWarning)).toBe(true);
    expect(food.ads.find((a) => a.id === "H2")!.impressionsToday).toBe(500);
    const few = projectLoungeSlots({
      campaigns,
      topics,
      settings: [],
      impressions: new Map([["H1|COMMUNITY_HOME", { today: 5, yesterday: 0 }]]),
      nowMs: NOW,
    });
    expect(few.surfaces[0]!.ads.every((a) => !a.fairnessWarning)).toBe(true);
  });

  it("공정성: 어제 시작 뒤 새로 시작한 광고는 비교에서 빠진다", () => {
    const fresh = { ...camp("H3", "COMMUNITY_HOME"), startAt: new Date(NOW - 3600_000).toISOString() };
    const m = projectLoungeSlots({
      campaigns: [...campaigns, fresh],
      topics,
      settings: [],
      impressions: new Map([
        ["H1|COMMUNITY_HOME", { today: 20, yesterday: 20 }],
        ["H2|COMMUNITY_HOME", { today: 20, yesterday: 20 }],
        ["H3|COMMUNITY_HOME", { today: 2, yesterday: 0 }],
      ]),
      nowMs: NOW,
    });
    const all = m.surfaces.find((s) => s.key === "all")!;
    const h3 = all.ads.find((a) => a.id === "H3")!;
    expect([h3.fairnessCompared, h3.fairnessWarning, h3.share]).toEqual([false, false, null]);
    expect(all.ads.find((a) => a.id === "H1")!.share).toBeCloseTo(0.5);
    expect(all.ads.every((a) => !a.fairnessWarning)).toBe(true);
  });
});

describe("회원 상품 전체/주제 구분", () => {
  it("전체 배너 상품 = 라운지 전체 · 주제 상품 = 주제 · 구분 없는 옛 상품·거래는 그대로", () => {
    expect(feedAdProductMatchesPlacement({ domain: "community", communityScope: "all" }, "COMMUNITY_HOME")).toBe(true);
    expect(feedAdProductMatchesPlacement({ domain: "community", communityScope: "all" }, "COMMUNITY_TOPIC")).toBe(false);
    expect(feedAdProductMatchesPlacement({ domain: "community", communityScope: "topic" }, "COMMUNITY_TOPIC")).toBe(true);
    expect(feedAdProductMatchesPlacement({ domain: "community", communityScope: "topic" }, "COMMUNITY_HOME")).toBe(false);
    expect(feedAdProductMatchesPlacement({ domain: "community", communityScope: null }, "COMMUNITY_HOME")).toBe(true);
    expect(feedAdProductMatchesPlacement({ domain: "trade", communityScope: null }, "TRADE_HOME")).toBe(true);
  });
});
