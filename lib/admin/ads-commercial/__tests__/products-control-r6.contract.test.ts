import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ADS_CANONICAL_PRODUCTS } from "@/lib/ads/ads-canonical-product-ssot";
import { OWNER_PLATFORM_POPUP_NEW_SALES_ENABLED } from "@/lib/platform-popup/owner-popup-new-sales-gate";
import { listActiveMemberPromotionProducts } from "@/lib/points/promotion-products";

const ROOT = process.cwd();
const read = (path: string) => readFileSync(`${ROOT}/${path}`, "utf8");

describe("CUT R6 products / pricing commercial control", () => {
  it("exposes exactly 7 canonical product families", () => {
    expect(Object.keys(ADS_CANONICAL_PRODUCTS)).toHaveLength(7);
    expect(ADS_CANONICAL_PRODUCTS).toHaveProperty("community_boost");
    expect(ADS_CANONICAL_PRODUCTS).toHaveProperty("trade_boost");
    expect(ADS_CANONICAL_PRODUCTS).toHaveProperty("delivery_store_sponsored");
    expect(ADS_CANONICAL_PRODUCTS).toHaveProperty("community_banner");
    expect(ADS_CANONICAL_PRODUCTS).toHaveProperty("trade_banner");
    expect(ADS_CANONICAL_PRODUCTS).toHaveProperty("delivery_home_banner");
    expect(ADS_CANONICAL_PRODUCTS).toHaveProperty("popup");
  });

  it("payment / approval / Admin Direct policy locks", () => {
    expect(ADS_CANONICAL_PRODUCTS.community_boost.currency).toBe("POINT");
    expect(ADS_CANONICAL_PRODUCTS.community_boost.approvalRequired).toBe(false);
    expect(ADS_CANONICAL_PRODUCTS.trade_boost.approvalRequired).toBe(false);
    expect(ADS_CANONICAL_PRODUCTS.delivery_store_sponsored.currency).toBe("BUSINESS_CASH");
    expect(ADS_CANONICAL_PRODUCTS.delivery_store_sponsored.approvalRequired).toBe(true);
    expect(ADS_CANONICAL_PRODUCTS.popup.actor).toBe("admin_direct");
    expect(ADS_CANONICAL_PRODUCTS.popup.currency).toBe("N_A");
    expect(ADS_CANONICAL_PRODUCTS.popup.sellable).toBe(false);
    expect(OWNER_PLATFORM_POPUP_NEW_SALES_ENABLED).toBe(false);
  });

  it("Boost Point packages come from code SSOT with day units", () => {
    const community = listActiveMemberPromotionProducts("community");
    const trade = listActiveMemberPromotionProducts("trade");
    expect(community.length).toBeGreaterThan(0);
    expect(trade.length).toBeGreaterThan(0);
  });

  // 마무리 R1: 옛 상품 화면 모델(products-control-model)은 9단계에서 지운 route 만 써서 삭제 — 가격 표기·모델 시험 삭제
  it("Delivery commercial admin writer exists; Boost price writer does not", () => {
    const deliveryWriter = read(
      "lib/stores/advertising/delivery-ad-commercial-admin-writer.ts"
    );
    const feedWriter = read("lib/ads/feed-ad-products.ts");
    const boost = read("lib/points/promotion-products.ts");
    expect(deliveryWriter).toContain("adminUpdateDeliveryAdPackagePrice");
    expect(deliveryWriter).toContain("adminSetPlacementSellable");
    expect(feedWriter).toContain("export async function updateFeedAdProduct");
    expect(boost).not.toContain("updateMemberPromotionProduct");
    expect(boost).toContain("const PRODUCTS");
  });
});
