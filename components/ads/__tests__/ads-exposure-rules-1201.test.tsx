// @vitest-environment jsdom
/**
 * 광고 어드민 통합 설계 §6 노출 규칙 (Owner 「권장안대로 승인」 2026-12-01) — 동작 시험.
 * - 피드 배너(정보공유·마켓 공통): 자리 수 = 올림(광고 수 ÷ 3) · 한 자리 최대 3 · 같은 광고 한 자리에만 · 0개 = 자리 없음
 * - 마켓 headline 비면 광고주 이름(PR #742 전 동작 복원)
 * - 이벤트 배너(feed_event)는 유료 피드 후보에서 뺌 · 후보 50개 자르기 없음
 * - DIPICK 홈 중간·업종 상단: 판 개수(최대 3)만큼 넘김
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/i18n/AppLanguageProvider", () => {
  const value = {
    language: "ko",
    t: (k: string) => (k === "ui_home_feed_ad_label" ? "광고" : k),
    safeT: (k: string) => (k === "ui_home_feed_ad_label" ? "광고" : k),
  };
  return { useI18n: () => value };
});
vi.mock("@/components/common/SamarketThumbnail", () => ({
  SamarketThumbnail: ({ src, alt }: { src: string; alt: string }) => <span data-thumb={src} data-alt={alt} />,
}));
vi.mock("@/components/destination/DestinationLink", () => ({
  DestinationLink: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/ads/feed-ad-event-client", () => ({
  FEED_AD_IMPRESSION_DWELL_MS: 1000,
  FEED_AD_IMPRESSION_MIN_RATIO: 0.5,
  feedAdCreativeIdOfSlide: (id: string) => id,
  sendFeedAdEvent: () => {},
}));
vi.mock("@/lib/platform-promotion-lifecycle/client-record-content-visit", () => ({
  recordPromotionContentVisitClient: () => {},
  notePromotionDeviceStateWrite: () => {},
}));
vi.mock("@/components/stores/advertising/DeliveryAdBanner", () => ({
  DeliveryAdBanner: ({ campaignId, adLabel }: { campaignId: string; adLabel: string }) => (
    <div data-test-delivery-banner={campaignId}>{adLabel}</div>
  ),
}));

import { FeedAdBannerCarousel } from "@/components/ads/FeedAdBannerCarousel";
import { DeliveryAdBannerCarousel } from "@/components/stores/advertising/DeliveryAdBannerCarousel";
import { inventoryViewFromKey } from "@/lib/stores/advertising/delivery-ad-banner-contract";
import type { FeedAdPublicCampaign } from "@/lib/ads/feed-ad-public-projection";
import { listEligibleFeedAdCampaigns } from "@/lib/ads/feed-ad-campaigns-db";
import { makeFakeSb, type Row } from "@/lib/ads/__tests__/helpers/fake-supabase-1104f";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pub = (id: string, placement: "TRADE_HOME" | "COMMUNITY_HOME", advertiserName = "", headline = ""): FeedAdPublicCampaign => ({
  id,
  placement,
  advertiserName,
  destinationType: "internal_page",
  destinationId: "",
  destinationUrl: "/market",
  slides: [
    {
      id: `s-${id}`,
      sortOrder: 1,
      imageUrl: `https://cdn.example.com/${id}.png`,
      imageUrlWide: "",
      altText: "",
      headline,
      description: "",
      ctaLabel: "",
      destinationType: null,
      destinationId: "",
      destinationUrl: "",
    },
  ],
});

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

/** 한 화면 세션에서 자리 0..n-1 을 그려 자리별 광고 id 를 모은다 */
async function renderSlots(
  domain: "trade" | "community",
  placement: "TRADE_HOME" | "COMMUNITY_HOME",
  pool: FeedAdPublicCampaign[],
  slots: number,
  surfaceKey: string,
  session = "sess-1"
): Promise<string[][]> {
  await act(async () =>
    root.render(
      <ul>
        {Array.from({ length: slots }, (_, o) => (
          <FeedAdBannerCarousel
            key={o}
            domain={domain}
            placement={placement}
            surfaceKey={surfaceKey}
            feedSessionId={session}
            slotOrdinal={o}
            campaignPool={pool}
          />
        ))}
      </ul>
    )
  );
  const items = [...container.querySelectorAll("[data-feed-ad-slot]")];
  return items.map((li) =>
    [...li.querySelectorAll("[data-thumb]")]
      .map((el) => el.getAttribute("data-thumb")!.replace(/^.*\/|\.png$/g, ""))
      // 넘김 끝의 첫 판 복제는 빼고 센다
      .filter((id, i, arr) => !(i === arr.length - 1 && arr.length > 1 && id === arr[0]))
  );
}

describe("피드 배너 자리 규칙 — 정보공유·마켓 공통 (설계 §6)", () => {
  for (const [domain, placement, surfaceKey] of [
    ["trade", "TRADE_HOME", "trade:home"],
    ["community", "COMMUNITY_HOME", "community:home"],
  ] as const) {
    it(`${domain}: 광고 7개 → 자리 3곳(3·3·1) · 같은 광고는 한 자리에만 · 4번째 자리부터 안 그림`, async () => {
      const pool = ["A", "B", "C", "D", "E", "F", "G"].map((id) => pub(`${domain}-${id}`, placement));
      const slots = await renderSlots(domain, placement, pool, 6, surfaceKey);
      expect(slots.map((s) => s.length)).toEqual([3, 3, 1]);
      const flat = slots.flat();
      expect(new Set(flat).size).toBe(7);
    });

    it(`${domain}: 광고 2개 → 자리 1곳(2개) · 0개 → 자리 없음`, async () => {
      const two = await renderSlots(domain, placement, [pub(`${domain}-A`, placement), pub(`${domain}-B`, placement)], 4, surfaceKey);
      expect(two.map((s) => s.length)).toEqual([2]);
      const none = await renderSlots(domain, placement, [], 4, surfaceKey);
      expect(none).toEqual([]);
      expect(container.querySelector("[data-feed-ad-slot]")).toBeNull();
    });
  }

  it("마켓: 여러 세션을 거치면 첫 자리에 모든 광고가 나온다(우선순위·등록 순서 없음)", async () => {
    const pool = ["A", "B", "C", "D"].map((id) => pub(`t-${id}`, "TRADE_HOME"));
    const seenSecond = new Set<string>();
    for (let i = 0; i < 30; i += 1) {
      const slots = await renderSlots("trade", "TRADE_HOME", pool, 2, "trade:home", `s-${i}`);
      expect(slots.map((s) => s.length)).toEqual([3, 1]);
      for (const id of slots[1]!) seenSecond.add(id);
    }
    expect(seenSecond.size).toBe(4);
  });

  it("마켓: 문구가 비면 그림 아래 줄에 광고주 이름 (PR #742 전 동작 복원)", async () => {
    const pool = [pub("t-A", "TRADE_HOME", "가게A"), pub("t-B", "TRADE_HOME", "가게B")];
    await act(async () =>
      root.render(
        <ul>
          <FeedAdBannerCarousel domain="trade" placement="TRADE_HOME" surfaceKey="trade:home" feedSessionId="x" slotOrdinal={0} campaignPool={pool} />
        </ul>
      )
    );
    const text = container.textContent ?? "";
    expect(text.includes("가게A") || text.includes("가게B")).toBe(true);
    const headline = container.querySelector("[data-feed-ad-slot] p");
    expect(["가게A", "가게B"]).toContain(headline?.textContent);
  });
});

describe("DIPICK 홈 중간·업종 상단 — 판 개수(최대 3)만큼 넘김 (설계 §6)", () => {
  const slide = (id: string) => ({ id, imageUrl: `https://cdn.example.com/${id}.png`, title: id, subtitle: null, ctaHref: "/stores" });

  it("배너 3개 → 넘김 3판 · 점 3개 · 지금 판 1개만 광고 인스턴스", async () => {
    await act(async () =>
      root.render(
        <DeliveryAdBannerCarousel
          slides={[slide("b1"), slide("b2"), slide("b3")]}
          inventory={inventoryViewFromKey("STORES_HOME_INLINE_1")}
          autoMs={5000}
          onAssetError={() => {}}
        />
      )
    );
    const root0 = container.querySelector("[data-delivery-ad-banner-carousel]");
    expect(root0?.getAttribute("data-delivery-ad-banner-carousel-count")).toBe("3");
    expect(container.querySelectorAll('[role="tab"]').length).toBe(3);
    expect(container.querySelectorAll("[data-test-delivery-banner]").length).toBe(1);
    // 점을 누르면 다음 판(다른 광고)이 그려진다
    const first = container.querySelector("[data-test-delivery-banner]")!.getAttribute("data-test-delivery-banner");
    await act(async () => (container.querySelectorAll('[role="tab"]')[1] as HTMLButtonElement).click());
    const second = container.querySelector("[data-test-delivery-banner]")!.getAttribute("data-test-delivery-banner");
    expect(first).toBe("b1");
    expect(second).toBe("b2");
  });

  it("배너 5개가 와도 최대 3판 · 1개면 점 없음 · 0개면 안 그림", async () => {
    const inv = inventoryViewFromKey("STORES_CATEGORY_TOP");
    await act(async () =>
      root.render(
        <DeliveryAdBannerCarousel slides={["a", "b", "c", "d", "e"].map(slide)} inventory={inv} autoMs={5000} onAssetError={() => {}} />
      )
    );
    expect(container.querySelectorAll('[role="tab"]').length).toBe(3);
    await act(async () =>
      root.render(<DeliveryAdBannerCarousel slides={[slide("a")]} inventory={inv} autoMs={5000} onAssetError={() => {}} />)
    );
    expect(container.querySelectorAll('[role="tab"]').length).toBe(0);
    expect(container.querySelectorAll("[data-test-delivery-banner]").length).toBe(1);
    await act(async () =>
      root.render(<DeliveryAdBannerCarousel slides={[]} inventory={inv} autoMs={5000} onAssetError={() => {}} />)
    );
    expect(container.innerHTML).toBe("");
  });
});

describe("공개 피드 후보 — 이벤트 배너 제외 · 50개 자르기 없음 (설계 §6)", () => {
  const future = new Date(Date.now() + 5 * 86_400_000).toISOString();
  const past = new Date(Date.now() - 86_400_000).toISOString();
  const camp = (id: string): Row => ({
    id,
    name: "",
    domain: "trade",
    placement: "TRADE_HOME",
    status: "active",
    priority: 100,
    start_at: past,
    end_at: future,
    destination_type: "internal_page",
    destination_id: "",
    destination_url: "/market",
    source: "ADMIN_DIRECT",
    request_id: null,
  });
  const creative = (campaign_id: string): Row => ({
    id: `cr-${campaign_id}`,
    campaign_id,
    sort_order: 1,
    image_url: "https://cdn.example.com/a.png",
    headline: "",
    is_active: true,
  });

  it("이벤트 배포가 연결된 캠페인(feed_event)은 유료 피드 후보에서 빠진다", async () => {
    const fake = makeFakeSb({
      feed_ad_campaigns: [camp("paid-1"), camp("event-1")],
      feed_ad_creatives: [creative("paid-1"), creative("event-1")],
      platform_promotion_distributions: [
        { id: "d1", content_type: "platform_event", content_id: "ev-1", channel_ref_type: "feed_ad_campaign", channel_ref_id: "event-1" },
      ],
    });
    const list = await listEligibleFeedAdCampaigns(fake.sb, "trade");
    expect(list.map((c) => c.id)).toEqual(["paid-1"]);
  });

  it("후보가 60개여도 전부 돌려준다(우선순위 정렬·50개 자르기 없음)", async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `c-${String(i).padStart(2, "0")}`);
    const fake = makeFakeSb({
      feed_ad_campaigns: ids.map(camp),
      feed_ad_creatives: ids.map(creative),
    });
    const list = await listEligibleFeedAdCampaigns(fake.sb, "trade");
    expect(list.length).toBe(60);
  });
});
