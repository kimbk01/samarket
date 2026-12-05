/**
 * S1 (2026-12-05) — 선반 원천 잠금: 제목이 뜻을 가진 선반은 자기 원천만.
 * 저장값이 허용 표 밖이면 앱·어드민 GET 이 같은 허용 첫 값으로 바꿔 쓴다.
 */
import { describe, expect, it } from "vitest";
import { composeLiveHomeFeed } from "@/lib/stores/composition/stores-composition-live";
import { resolveHomeShelfProductCatalog } from "@/lib/stores/product/stores-home-shelf-product-resolve";
import { allowedDataSourcesForShelf } from "@/lib/stores/product/stores-home-data-source";
import type { StoreHomeFeedItem } from "@/lib/stores/store-home-feed-types";

function openStoreWithoutCampaign(id: string): StoreHomeFeedItem {
  return {
    id,
    slug: id,
    nameKo: "매장",
    tagline: null,
    primarySlug: "restaurant",
    primaryNameKo: "음식",
    regionLabel: "Manila",
    status: "open",
    rating: 4.5,
    reviewCount: 10,
    deliveryAvailable: true,
    pickupAvailable: true,
    minOrderLabel: null,
    estPrepLabel: "20분",
    prepMinutes: 20,
    rideMinutes: 15,
    etaLabel: "약 25~35분",
    deliveryFeeLabel: null,
    deliveryFeeStrikePhp: null,
    paymentMethodsLine: "",
    distanceKm: 1.2,
    featuredItems: [{ productId: `p-${id}`, name: "치킨", price: 500 }],
    profileImageUrl: null,
    isFeatured: false,
    commerce: {
      minOrderPhp: null,
      deliveryFeePhp: null,
      freeDeliveryOverPhp: null,
      deliveryCourierLabel: null,
      deliveryFeeMode: null,
      deliveryFeeStrikeReferencePhp: null,
      prepMinutes: 20,
      estPrepLabel: "20분",
      deliveryRideDisplayManual: null,
      paymentMethodsLegacy: null,
      paymentMethodsConfig: null,
    },
    firstListedAt: null,
  } as StoreHomeFeedItem;
}

describe("S1 home shelf data source lock", () => {
  it("editorial_promo saved with order_now resolves to editorial_promo", () => {
    const shelves = resolveHomeShelfProductCatalog([
      { shelfId: "editorial_promo", productConfig: { dataSource: "order_now" } },
    ]);
    expect(shelves.find((s) => s.shelfId === "editorial_promo")?.dataSource).toBe("editorial_promo");
    expect(shelves.find((s) => s.shelfId === "editorial_promo")?.productConfig.dataSource).toBe(
      "editorial_promo"
    );
  });

  it("popular_menu saved with high_rating resolves to popular_menu", () => {
    const shelves = resolveHomeShelfProductCatalog([
      { shelfId: "popular_menu", productConfig: { dataSource: "high_rating" } },
    ]);
    expect(shelves.find((s) => s.shelfId === "popular_menu")?.dataSource).toBe("popular_menu");
  });

  it("「할인/프로모션」 선반은 캠페인 없는 영업 매장을 담지 않는다", () => {
    const shelves = resolveHomeShelfProductCatalog([
      { shelfId: "editorial_promo", productConfig: { dataSource: "order_now" } },
    ]);
    const composition = composeLiveHomeFeed([openStoreWithoutCampaign("s1")], null, shelves);
    expect(composition.campaignFood).toHaveLength(0);
  });

  it("allowed table: one source per titled shelf", () => {
    expect(allowedDataSourcesForShelf("order_now")).toEqual(["order_now"]);
    expect(allowedDataSourcesForShelf("editorial_promo")).toEqual(["editorial_promo"]);
    expect(allowedDataSourcesForShelf("rest_stores")).toEqual(["rest_stores"]);
    expect(allowedDataSourcesForShelf("unknown_shelf", "slot4Food")).toEqual(["high_rating"]);
  });
});

describe("S7 「지금 주문 가능」 기본 부제 (구조 확인)", () => {
  it("부제가 실제 조건(배달 가능)과 같고 「포장」을 말하지 않는다", () => {
    const orderNow = resolveHomeShelfProductCatalog([]).find((s) => s.shelfId === "order_now")!;
    expect(orderNow.subtitleKo).not.toContain("포장");
    expect(orderNow.subtitleEn?.toLowerCase()).not.toContain("pickup");
    expect(orderNow.subtitleKo).toContain("배달");
  });
});
