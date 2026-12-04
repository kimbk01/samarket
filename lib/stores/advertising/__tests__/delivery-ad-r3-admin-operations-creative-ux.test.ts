/**
 * R3 — Admin Delivery Ads operations + creative UX recovery (static/source contracts).
 * R3-T1 .. R3-T37 where source/static proof is possible.
 */

import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { readFileSync, existsSync } from "node:fs";
import { withCatalogCopy } from "@/lib/i18n/__tests__/support/source-with-catalog-copy";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_DELIVERY_ADS_HUB_DEFAULT_VIEW,
  ADMIN_DELIVERY_ADS_ACTIONABLE_LIST_BUCKETS,
  ADMIN_DELIVERY_ADS_HISTORY_LIST_BUCKETS,
  ADMIN_DELIVERY_ADS_PERFORMANCE_LIFECYCLES,
  R3_ADMIN_NO_FIRST_PARTY_CREATE,
  R3_ADMIN_PARTNER_NOT_PRODUCT,
  R3_COMMERCIAL_MATRIX_DURATIONS,
  R3_COMMERCIAL_MATRIX_EXPECTED_CELLS,
  R3_COMMERCIAL_MATRIX_PRODUCTS,
  R3_COMMERCIAL_MATRIX_SEED_CODES,
  adminDeliveryAdFundingErrorHumanKey,
  adminDeliveryAdHubRowPrimaryCta,
  adminDeliveryAdInventoryAspectLabel,
  adminDeliveryAdInventoryHumanLabel,
  adminDeliveryAdProductHumanLabel,
  adminDeliveryAdStoreSponsoredNeedsCreative,
  adminDeliveryAdsHubApiBucket,
  formatAdminDeliveryAdPriceOrUnset,
  isAdminDeliveryAdHubListItemVisible,
  isAdminDeliveryAdPerformanceLifecycle,
  isAdminDeliveryAdPriceUnset,
  r3CommercialMatrixExpectedCellCount,
} from "@/lib/stores/advertising/delivery-ad-admin-r3-presentation";
import { mapAdminDeliveryAdActionQueuePresentation } from "@/lib/stores/advertising/delivery-ad-admin-action-queue-presentation";
import { formatDeliveryAdPhpMinor } from "@/lib/stores/advertising/delivery-ad-commercial-labels";
import { DELIVERY_AD_ADMIN_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";

const root = process.cwd();
const read = (rel: string) => withCatalogCopy(readFileSync(join(root, rel), "utf8"));

const mapper = () =>
  read("lib/stores/advertising/delivery-ad-admin-r3-presentation.ts");
/** D 단계: 회원 화면이 쓰는 키는 admin-member-shared 로 옮겨짐 — 두 파일을 함께 본다 */
const i18n = () => read("lib/i18n/catalog/admin-delivery-ads.ts") + read("lib/i18n/catalog/admin-member-shared.ts");

describe("R3 Admin Delivery Ads operations + creative UX", () => {
  it("R3-T1 — presentation mapper module exists", () => {
    expect(existsSync(join(root, "lib/stores/advertising/delivery-ad-admin-r3-presentation.ts"))).toBe(
      true
    );
    expect(mapper()).toContain("ADMIN_DELIVERY_ADS_HUB_DEFAULT_VIEW");
  });

  it("R3-T2 — hub default view is actionable (not all/ended)", () => {
    expect(ADMIN_DELIVERY_ADS_HUB_DEFAULT_VIEW).toBe("actionable");
  });

  it("R3-T3 — actionable list buckets are needs_creative + review", () => {
    expect([...ADMIN_DELIVERY_ADS_ACTIONABLE_LIST_BUCKETS]).toEqual([
      "needs_creative",
      "review",
    ]);
    expect(
      isAdminDeliveryAdHubListItemVisible({
        view: "actionable",
        listBucket: "needs_creative",
      })
    ).toBe(true);
    expect(
      isAdminDeliveryAdHubListItemVisible({
        view: "actionable",
        listBucket: "ended",
      })
    ).toBe(false);
  });

  it("R3-T4 — ended demoted to history view", () => {
    expect([...ADMIN_DELIVERY_ADS_HISTORY_LIST_BUCKETS]).toEqual(["ended", "rejected"]);
    expect(
      isAdminDeliveryAdHubListItemVisible({ view: "history", listBucket: "ended" })
    ).toBe(true);
    expect(adminDeliveryAdsHubApiBucket("actionable")).toBe("all");
    expect(adminDeliveryAdsHubApiBucket("history")).toBe("all");
  });

  // 어드민 감사 9단계 L4: 「R3-T5 — Action Queue remains primary ahead of execution list」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  it("R3-T6 — hub header has 배달 광고 + SectionNav owns commercial/first-party CTAs", () => {
    expect(R3_ADMIN_NO_FIRST_PARTY_CREATE).toBe(false);
    const nav = read("components/admin/stores/AdminDeliveryAdsSectionNav.tsx");
    expect(nav).toContain("DELIVERY_AD_ADMIN_ROUTES.commercialSettings");
    expect(nav).toContain("DELIVERY_AD_ADMIN_ROUTES.firstPartyNew");
    expect(nav).toContain('data-admin-delivery-ads-commercial-link');
    expect(nav).toContain('data-admin-delivery-ads-first-party-cta="1"');
    expect(nav).toContain('data-admin-ads-nav-primary-create="1"');
  });

  it("R3-T7 — Store Promotion never needs creative", () => {
    expect(adminDeliveryAdStoreSponsoredNeedsCreative()).toBe(false);
    const aq = mapAdminDeliveryAdActionQueuePresentation({
      productKind: "store_sponsored",
      lifecycleStatus: "SUBMITTED",
      creativeAssetPath: null,
    });
    expect(aq.bucket).not.toBe("needs_creative");
    expect(aq.cta).not.toBe("produce_banner");
  });

  it("R3-T8 — Banner needs_creative discoverability paths", () => {
    const aq = mapAdminDeliveryAdActionQueuePresentation({
      productKind: "banner",
      lifecycleStatus: "SUBMITTED",
      creativeAssetPath: null,
    });
    expect(aq.bucket).toBe("needs_creative");
    expect(aq.cta).toBe("produce_banner");
  });

  it("R3-T9 — produce_banner CTA uses focus=creative", () => {
    const cta = adminDeliveryAdHubRowPrimaryCta({
      campaignId: "c1",
      productKind: "banner",
      lifecycleStatus: "SUBMITTED",
      listBucket: "needs_creative",
      creativeAssetPath: null,
    });
    expect(cta.focus).toBe("creative");
    // 어드민 재감사 v2 §7: 링크는 광고 상세(수정 모드)로 바로 — 상세 화면은 focus 를 쓰지 않는다
    expect(cta.href).toBe("/admin/advertising/ads/delivery_banner/c1?edit=1");
  });

  it("R3-T10 — NULL price ≠ ₱0; matrix shows unset guide (not placeholder-only)", () => {
    expect(formatAdminDeliveryAdPriceOrUnset(null, "ko")).toBe("미설정");
    expect(formatAdminDeliveryAdPriceOrUnset(undefined, "en")).toBe("Not set");
    expect(formatAdminDeliveryAdPriceOrUnset(null, "ko")).not.toContain("₱0");
    expect(isAdminDeliveryAdPriceUnset(null)).toBe(true);
    expect(formatDeliveryAdPhpMinor(null)).toBe("—");
    expect(formatAdminDeliveryAdPriceOrUnset(0, "ko")).toBe(formatDeliveryAdPhpMinor(0));
  });

  it("R3-T11 — human product/placement labels", () => {
    expect(adminDeliveryAdProductHumanLabel("store_sponsored", "ko")).toBe("매장 홍보");
    expect(adminDeliveryAdProductHumanLabel("banner", "ko")).toBe("DIPICK 배너");
    expect(adminDeliveryAdInventoryHumanLabel("STORES_HOME_FEED", "ko")).toBe(
      "DIPICK 홈 매장 광고"
    );
    expect(adminDeliveryAdInventoryHumanLabel("STORES_HOME_HERO", "ko")).toContain("배너");
    expect(i18n()).toContain("매장 홍보");
    expect(i18n()).toContain("배너 광고");
  });

  it("R3-T12 — aspect from inventory SSOT (39:16 / 3:1)", () => {
    expect(adminDeliveryAdInventoryAspectLabel("STORES_HOME_HERO")).toBe("39:16");
    expect(adminDeliveryAdInventoryAspectLabel("STORES_SEARCH_TOP")).toBe("3:1");
    const studio = read("components/admin/stores/AdminDeliveryAdBannerStudioView.tsx");
    expect(studio).toContain("adminDeliveryAdInventoryAspectLabel");
    expect(studio).toContain("formatBannerPixelGuideLine");
    expect(studio).toContain('data-admin-banner-pixel-guide="1"');
    expect(studio).toContain("data-admin-banner-aspect");
  });

  it("R3-T13 — performance lifecycle gate ACTIVE/ENDED only", () => {
    expect([...ADMIN_DELIVERY_ADS_PERFORMANCE_LIFECYCLES]).toEqual(["ACTIVE", "ENDED"]);
    expect(isAdminDeliveryAdPerformanceLifecycle("ACTIVE")).toBe(true);
    expect(isAdminDeliveryAdPerformanceLifecycle("ENDED")).toBe(true);
    expect(isAdminDeliveryAdPerformanceLifecycle("SUBMITTED")).toBe(false);
    expect(isAdminDeliveryAdPerformanceLifecycle("UNDER_REVIEW")).toBe(false);
  });

  // 어드민 감사 9단계 L4: 「R3-T14 — detail section priority R3 A→J markers」 — 삭제된 배달 광고 상세 부품만 보던 시험이라 정리

  // 어드민 감사 9단계 L4: 「R3-T15 — banner incomplete: produce CTA + approve readiness gate preserved」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  // 어드민 감사 9단계 L4: 「R3-T16 — no second sticky footer invented」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  it("R3-T17 — funding never renders snapshot_missing raw", () => {
    expect(adminDeliveryAdFundingErrorHumanKey("snapshot_missing")).toBe(
      "admin_delivery_ads_funding_err_snapshot"
    );
    expect(i18n()).toContain("admin_delivery_ads_funding_err_snapshot");
  });

  it("R3-T18 — commercial matrix 2 products / 9 launch-sellable package cells", () => {
    expect([...R3_COMMERCIAL_MATRIX_PRODUCTS]).toEqual(["store_sponsored", "banner"]);
    expect([...R3_COMMERCIAL_MATRIX_DURATIONS]).toEqual([7, 15, 30]);
    expect([...R3_COMMERCIAL_MATRIX_SEED_CODES]).toEqual(["7_day", "15_day", "30_day"]);
    expect(R3_COMMERCIAL_MATRIX_EXPECTED_CELLS).toBe(9);
    expect(r3CommercialMatrixExpectedCellCount()).toBe(9);
  });

  // 어드민 감사 9단계 L4: 「R3-T19 — commercial writes still use existing P0-B API ops」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  // 어드민 감사 9단계 L4: 「R3-T20 — custom package via sheet/panel; extension collapsed; Partner unified link」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  it("R3-T21 — Partner not fabricated as ad product (membership separate)", () => {
    expect(R3_ADMIN_PARTNER_NOT_PRODUCT).toBe(true);
  });

  // 어드민 감사 9단계 L4: 「R3-T22 — hub campaign row has one primary CTA」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  it("R3-T23 — Action Queue CTA labels preserved (검토하기/배너 제작/다시 검토)", () => {
    expect(i18n()).toContain("검토하기");
    expect(i18n()).toContain("배너 제작");
    expect(i18n()).toContain("다시 검토");
  });

  // 어드민 감사 9단계 L4: 「R3-T24 — Action Queue commercial-ish summary when data available」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  it("R3-T25 — i18n catalog has R3 keys (ko+en)", () => {
    const src = i18n();
    // 어드민 감사 9단계 L4: 삭제된 관제·상세·상업 설정 부품만 쓰던 키(보기 탭·소재 버튼·감사 접기·가격표 제목)는 카탈로그에서도 정리
    for (const key of ["admin_delivery_ads_price_unset", "admin_delivery_ads_section_creative_produce"]) {
      expect(src).toContain(`${key}:`);
    }
    expect(src).toMatch(/ko:\s*\{[\s\S]*admin_delivery_ads_price_unset/);
    expect(src).toMatch(/en:\s*\{[\s\S]*admin_delivery_ads_price_unset/);
  });

  it("R3-T26 — funding gate / R1 / R2 writers not rewritten by R3 UI", () => {
    expect(mapper()).toContain("Does not mutate funding gate");
    // Owner R1 presentation file untouched by hub default change
    const r1 = read("lib/stores/advertising/owner-delivery-ad-r1-presentation.ts");
    expect(r1).toContain("OWNER_ADS_R1_OPERATIONS_PANEL_ENABLED");
    const r2 = read("lib/stores/advertising/delivery-ad-admin-action-queue-presentation.ts");
    expect(r2).toContain("mapAdminDeliveryAdActionQueuePresentation");
  });

  it("R3-T27 — no migration / seed price enable in R3 presentation", () => {
    expect(mapper()).not.toMatch(/UPDATE.*price|enable.*package.*true/i);
    // create still defaults enabled:false
  });

  it("R3-T28 — commercial settings route unchanged", () => {
    expect(DELIVERY_AD_ADMIN_ROUTES.commercialSettings).toBe(
      "/admin/advertising/products?tab=cash"
    );
  });

  // 어드민 감사 9단계 L4: 「R3-T29 — hub today summary uses queue aggregation + server summary」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  // 어드민 감사 9단계 L4: 「R3-T30 — detail creative title discoverable as 배너 제작」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  // 어드민 감사 9단계 L4: 「R3-T31 — audit collapsed by default」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  // 어드민 감사 9단계 L4: 「R3-T32 — product acceptingApplications in advanced commercial settings」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  it("R3-T33 — Store Promotion + Banner matrices both rendered", () => {
    expect([...R3_COMMERCIAL_MATRIX_PRODUCTS]).toContain("banner");
    expect([...R3_COMMERCIAL_MATRIX_PRODUCTS]).toContain("store_sponsored");
  });

  // 어드민 감사 9단계 L4: 「R3-T34 — hub row shows placement human label + price unset copy」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  // 어드민 감사 9단계 L4: 「R3-T35 — android/ios WIP not touched by this R3 surface (path contract)」 — 삭제된 배달 광고 관제·상세·상업 설정·처리 대기 부품만 보던 시험이라 정리

  it("R3-T36 — organic/paid resolver and Owner R1 ops flag unchanged", () => {
    const organic = read("lib/stores/advertising/delivery-ad-layers.ts");
    expect(organic.length).toBeGreaterThan(0);
    const r1 = read("lib/stores/advertising/owner-delivery-ad-r1-presentation.ts");
    expect(r1).toContain("false as const");
  });

  it("R3-T37 — export constants available for tests", () => {
    expect(ADMIN_DELIVERY_ADS_HUB_DEFAULT_VIEW).toBeTruthy();
    expect(R3_COMMERCIAL_MATRIX_EXPECTED_CELLS).toBe(9);
    expect(R3_ADMIN_NO_FIRST_PARTY_CREATE).toBe(false);
    expect(R3_ADMIN_PARTNER_NOT_PRODUCT).toBe(true);
  });
});
