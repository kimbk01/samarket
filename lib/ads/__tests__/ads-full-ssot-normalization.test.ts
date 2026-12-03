/**
 * Ads / Exposure FULL SSOT — targeted contract proofs (no new engine).
 */
import { describe, expect, it } from "vitest";
import {
  ADS_CANONICAL_PRODUCTS,
  adsCanonicalPublicName,
} from "@/lib/ads/ads-canonical-product-ssot";
import { BANNER_PLACEMENT_CAPACITY_SSOT } from "@/lib/ads/banner-placement-capacity-ssot";
import { FEED_AD_SLIDE_INTERVAL_MS } from "@/lib/ads/feed-ad-geometry";
import { DELIVERY_AD_OWNER_PRICING_PRODUCT } from "@/lib/stores/advertising/owner-store-sponsored-contract";
import { LAUNCH_BANNER_PLACEMENTS } from "@/lib/stores/advertising/delivery-ad-launch-placement-product";
import { listActiveMemberPromotionProducts } from "@/lib/points/promotion-products";
import {
  adminMenu,
  filterMenuByRole,
  filterMenuForPublicSidebar,
} from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";

describe("Ads FULL SSOT normalization", () => {
  it("PHASE1 — Delivery Sponsored commercial package authority is CONFIGURED", () => {
    expect(DELIVERY_AD_OWNER_PRICING_PRODUCT.status).toBe("CONFIGURED");
    expect(DELIVERY_AD_OWNER_PRICING_PRODUCT.packageAuthority).toBe("delivery_ad_packages");
    expect(DELIVERY_AD_OWNER_PRICING_PRODUCT.currency).toBe("BUSINESS_CASH");
    expect(DELIVERY_AD_OWNER_PRICING_PRODUCT.businessCashOnSubmit).toBe(true);
    expect(DELIVERY_AD_OWNER_PRICING_PRODUCT.chargeCollection).toBe(false);
    expect(ADS_CANONICAL_PRODUCTS.delivery_store_sponsored.commercialFamily).toBe(
      "delivery_ad_packages"
    );
  });

  it("PHASE2 — Community/Trade boost SKUs require no admin approval", () => {
    for (const p of listActiveMemberPromotionProducts()) {
      expect(p.requiresAdminApproval).toBe(false);
      expect(p.priceAsset).toBe("D_POINT");
    }
    expect(ADS_CANONICAL_PRODUCTS.community_boost.approvalRequired).toBe(false);
    expect(ADS_CANONICAL_PRODUCTS.trade_boost.approvalRequired).toBe(false);
  });

  it("PHASE3 — Feed/Delivery carousel intervals reference capacity SSOT (values locked)", () => {
    expect(FEED_AD_SLIDE_INTERVAL_MS).toBe(4000);
    expect(FEED_AD_SLIDE_INTERVAL_MS).toBe(
      BANNER_PLACEMENT_CAPACITY_SSOT.COMMUNITY_HOME.rotationIntervalMs
    );
    expect(LAUNCH_BANNER_PLACEMENTS[0]?.autoSlideMs).toBe(5000);
    expect(LAUNCH_BANNER_PLACEMENTS[0]?.autoSlideMs).toBe(
      BANNER_PLACEMENT_CAPACITY_SSOT.STORES_HOME_HERO.rotationIntervalMs
    );
  });

  it("PHASE5 — 광고 10개 메뉴 + 이벤트·앱 진입 묶음 (광고 어드민 통합 2026-12-01 · 설계 v3 §4 · 어드민 감사 4단계 프로모션 탭 해체 2026-12-03)", () => {
    expect(findAdminMenuByKey(adminMenu, "ads-legacy")).toBeUndefined();
    const routingAds = filterMenuByRole(adminMenu, "master").find((i) => i.key === "ads");
    const publicAds = filterMenuForPublicSidebar(routingAds?.children ?? []).map((c) => c.key);
    expect(publicAds).toEqual([
      "ads-advertising-workspace",
      "ads-console-all",
      "ads-console-approvals",
      "ads-console-new",
      "ads-authority-products",
      "ads-authority-placements",
      "ads-console-sanctions",
      "ads-console-payments",
      "ads-authority-charge-inquiry",
      "ads-authority-history",
      // 어드민 감사 4단계: 프로모션 탭을 없애고 이벤트·앱 진입을 광고·이벤트 탭으로 옮김
      "ads-section-events",
      "ads-section-startup",
    ]);
  });

  it("PHASE6 — PUBLIC canonical product names", () => {
    expect(adsCanonicalPublicName("trade_boost", true)).toBe("거래 상위노출");
    expect(adsCanonicalPublicName("community_boost", true)).toBe("커뮤니티 상위노출");
    expect(adsCanonicalPublicName("delivery_store_sponsored", true)).toBe("배달 매장 홍보");
    expect(adsCanonicalPublicName("popup", true)).toBe("팝업");
  });
});
