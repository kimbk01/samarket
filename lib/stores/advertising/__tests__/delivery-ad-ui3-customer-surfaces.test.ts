/**
 * UI-3 — Customer ad surface contracts (HOME gap cards, hero, search).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DELIVERY_AD_CUSTOMER_AD_TAG_CLASS } from "@/lib/stores/advertising/delivery-ad-design-board-contract";

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

describe("UI-3 customer ad surfaces", () => {
  it("C1 — gap HOME cards show sponsored tag when benefit.sponsored", () => {
    for (const file of [
      "components/stores/home/presentation/StoresHomeStoreTeaserCard.tsx",
      "components/stores/home/presentation/StoresHomeBrandCircularCard.tsx",
    ]) {
      const src = read(file);
      expect(src).toContain("DeliveryAdCustomerAdTag");
      expect(src).toContain("benefit?.sponsored");
      expect(src).toContain("deliveryAdTagLabelKey(isSample)"); // 광고 감사 2026-12-01: 샘플이면 「샘플 광고」
    }
  });

  it("C1 — existing HOME paid cards preserve ad tag", () => {
    for (const file of [
      "components/stores/home/presentation/StoresHomeTimesaleRowCard.tsx",
      "components/stores/home/presentation/StoresHomeStoreHorizontalCard.tsx",
      "components/stores/home/presentation/StoresHomeHighRatingFoodCard.tsx",
      "components/stores/home/presentation/StoresHomeFoodRailCard.tsx",
    ]) {
      expect(read(file)).toContain("DeliveryAdCustomerAdTag");
    }
  });

  it("C1 wiring — composition slot passes sponsored benefit for paid rest stores", () => {
    const slot = read("components/stores/home/hub/StoresHomeCompositionSlotSection.tsx");
    expect(slot).toContain("sponsored: true");
    expect(slot).toContain("orderHomeRestStoresForPaidInsertion");
  });

  it("C2 — category row card ad tag contract", () => {
    const category = read("components/stores/browse/StoreBrowseCategoryRowCard.tsx");
    expect(category).toContain("DeliveryAdCustomerAdTag");
    expect(category).toContain("campaignBenefit?.sponsored");
  });

  it("C3 — hero banner uses DeliveryAdBanner + ad label", () => {
    const hero = read("components/stores/home/hub/StoresHomeHeroBanner.tsx");
    expect(hero).toContain("DeliveryAdBanner");
    expect(hero).toContain("store_insertion_sponsored");
  });

  it("C4 — search results banner slot before store list (통합 검색 배달 구역 · 디픽 재감사 2026-12-06 D1)", () => {
    const search = read("components/search/global/GlobalSearchView.tsx");
    const bannerIdx = search.indexOf("<DeliverySearchTopBanner");
    const storesIdx = search.indexOf("deliveryStores.map(");
    expect(bannerIdx).toBeGreaterThan(-1);
    expect(storesIdx).toBeGreaterThan(bannerIdx);
    const banner = read("components/delivery/search/DeliverySearchTopBanner.tsx");
    expect(banner).toContain("DeliveryAdBanner");
    expect(banner).toContain('data-delivery-ad-inventory="STORES_SEARCH_TOP"');
  });

  it("Customer ad tag uses design-board orange class", () => {
    expect(read("components/stores/advertising/DeliveryAdCustomerAdTag.tsx")).toContain(
      "DELIVERY_AD_CUSTOMER_AD_TAG_CLASS"
    );
    expect(DELIVERY_AD_CUSTOMER_AD_TAG_CLASS).toContain("#FF8A00");
  });
});

describe("광고 감사 2026-12-01 계약 충돌 4 — 샘플 매장 홍보 표기", () => {
  it("샘플 매장 = 「샘플 광고」 · 그 외 = 「광고」 (마스터 SSOT §1, 배너와 같은 규칙)", async () => {
    const { deliveryAdTagLabelKey } = await import("@/lib/stores/advertising/delivery-ad-tag-label");
    expect(deliveryAdTagLabelKey(true)).toBe("store_insertion_sample_ad");
    expect(deliveryAdTagLabelKey(false)).toBe("store_insertion_sponsored");
    expect(deliveryAdTagLabelKey(undefined)).toBe("store_insertion_sponsored");
  });
  it("그림 위 광고 표기도 샘플 매장이면 「샘플 광고」", async () => {
    const { resolveHomeShelfCardBenefit } = await import("@/lib/stores/product/stores-home-shelf-card-benefit");
    const base = {
      storeId: "s1",
      couponIntegration: "off" as never,
      adIntegration: "sponsored_badge" as never,
      badgeMode: "sponsored" as never,
      benefitLineMode: "off" as never,
      maps: { adsByStoreId: new Map([["s1", { headline: null } as never]]), couponsByStoreId: new Map() },
      labels: { sponsored: "AD", sampleSponsored: "SAMPLE AD", coupon: "C", couponDiscount: (d: string) => d, couponMinOrder: (a: string) => a, adHeadline: (h: string) => h },
    };
    expect(resolveHomeShelfCardBenefit({ ...base, isSampleStore: true })?.imageBadgeLabel).toBe("SAMPLE AD");
    expect(resolveHomeShelfCardBenefit(base)?.imageBadgeLabel).toBe("AD");
  });
});
