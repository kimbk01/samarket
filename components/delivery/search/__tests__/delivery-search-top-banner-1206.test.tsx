/**
 * 디픽 재감사 2026-12-06 D1 — 검색 상단 광고 배너를 그리는 화면이 0곳이었다
 * (어댑터가 `searchTopBanner` 를 버리고, 배너를 그리던 `DeliverySearchResults` 는 렌더 0곳).
 * 시험: 어댑터가 배너를 넘기고, 통합 검색 배달 구역용 배너 컴포넌트가 실제로 그린다.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  usePathname: () => "/search",
  useSearchParams: () => new URLSearchParams(),
}));
import { DeliverySearchTopBanner } from "@/components/delivery/search/DeliverySearchTopBanner";
import { searchDeliveryForGlobal } from "@/lib/search/global/adapters/delivery-search-adapter";
import type { SearchTopBannerSlide } from "@/lib/stores/load-store-search-top-banners";
import { translate } from "@/lib/i18n/messages";
import { FALLBACK_APP_LANGUAGE } from "@/lib/i18n/config";

const BANNER: SearchTopBannerSlide = {
  campaignId: "c-1",
  storeId: "s-1",
  imageUrl: "https://cdn.example/ad.png",
  href: "/stores/chicken-house",
  headline: "Hot chicken",
  subcopy: null,
  inventoryKey: "STORES_SEARCH_TOP",
  aspectRatioWidth: 3,
  aspectRatioHeight: 1,
  exposureToken: "tok-1",
  isSampleStore: false,
};

const STORE = {
  id: "s-1",
  slug: "chicken-house",
  store_name: "Chicken House",
  description: null,
  profile_image_url: null,
  rating_avg: null,
  review_count: null,
  district: null,
  city: null,
  region: null,
};

function mockFetch(body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }))
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("D1 검색 상단 배너 — 어댑터", () => {
  it("/api/stores/search 의 searchTopBanner 를 결과와 함께 돌려준다", async () => {
    mockFetch({ ok: true, stores: [STORE], menus: [], searchTopBanner: BANNER });
    const r = await searchDeliveryForGlobal("chicken", new AbortController().signal);
    expect(r.ok).toBe(true);
    expect(r.ok && r.searchTopBanner?.campaignId).toBe("c-1");
    expect(r.ok && r.searchTopBanner?.exposureToken).toBe("tok-1");
  });

  it("배너 매장이 화면 목록에 없으면(화면 거르기에서 빠짐) null — 재감사 2026-12-06", async () => {
    mockFetch({ ok: true, stores: [STORE], menus: [], searchTopBanner: { ...BANNER, storeId: "s-other" } });
    const r = await searchDeliveryForGlobal("chicken", new AbortController().signal);
    expect(r.ok && r.searchTopBanner).toBeNull();
  });

  it("배너가 없거나 형식이 틀리면 null", async () => {
    mockFetch({ ok: true, stores: [STORE], menus: [] });
    const a = await searchDeliveryForGlobal("chicken", new AbortController().signal);
    expect(a.ok && a.searchTopBanner).toBeNull();
    mockFetch({ ok: true, stores: [STORE], menus: [], searchTopBanner: { campaignId: "c-1" } });
    const b = await searchDeliveryForGlobal("chicken", new AbortController().signal);
    expect(b.ok && b.searchTopBanner).toBeNull();
  });
});

describe("D1 검색 상단 배너 — 그리기", () => {
  it("배너 + 매장 결과가 있으면 광고 배너를 그린다 (「광고」 표기·소재·이동 주소)", () => {
    const html = renderToStaticMarkup(<DeliverySearchTopBanner banner={BANNER} storeCount={1} />);
    expect(html).toContain('data-delivery-ad-inventory="STORES_SEARCH_TOP"');
    expect(html).toContain("https://cdn.example/ad.png");
    expect(html).toContain("/stores/chicken-house");
    expect(html).toContain(translate(FALLBACK_APP_LANGUAGE, "store_insertion_sponsored"));
    expect(html).not.toContain(translate(FALLBACK_APP_LANGUAGE, "store_insertion_sample_ad"));
  });

  it("샘플 매장 배너는 「샘플 광고」", () => {
    const html = renderToStaticMarkup(
      <DeliverySearchTopBanner banner={{ ...BANNER, isSampleStore: true }} storeCount={1} />
    );
    expect(html).toContain(translate(FALLBACK_APP_LANGUAGE, "store_insertion_sample_ad"));
  });

  it("배너가 없거나 매장 결과가 0이면 아무것도 그리지 않는다", () => {
    expect(renderToStaticMarkup(<DeliverySearchTopBanner banner={null} storeCount={3} />)).toBe("");
    expect(renderToStaticMarkup(<DeliverySearchTopBanner banner={BANNER} storeCount={0} />)).toBe("");
  });
});
