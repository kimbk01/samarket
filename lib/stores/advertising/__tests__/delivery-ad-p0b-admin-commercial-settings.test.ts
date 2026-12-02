/**
 * P0-B Admin commercial settings — targeted contract tests.
 */

import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { readFileSync } from "node:fs";
import { withCatalogCopy } from "@/lib/i18n/__tests__/support/source-with-catalog-copy";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DELIVERY_AD_COMMERCIAL_PLACEMENT_LABELS,
  deliveryAdCommercialPlacementLabel,
  formatDeliveryAdPhpMinor,
  parseDeliveryAdPhpMajorToMinor,
} from "@/lib/stores/advertising/delivery-ad-commercial-labels";
import {
  assertCampaignCommercialSnapshotImmutable,
  calculateDeliveryAdCommercialQuote,
  calculateDeliveryAdExtensionQuote,
  type DeliveryAdPackageRow,
} from "@/lib/stores/advertising/delivery-ad-commercial-contract";
import { DELIVERY_AD_ADMIN_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";

const root = process.cwd();
const read = (p: string) => withCatalogCopy(readFileSync(join(root, p), "utf8"));

describe("P0-B Admin delivery ad commercial settings", () => {
  it("T1 — Admin settings route + component exist", () => {
    expect(DELIVERY_AD_ADMIN_ROUTES.commercialSettings).toBe(
      "/admin/delivery-ads/commercial-settings"
    );
    // 광고 설계 v4 7-19 (2026-12-01): 옛 주소는 광고·배너 › 상품·가격으로 넘긴다
    expect(read("app/admin/delivery-ads/commercial-settings/page.tsx")).toContain(
      'adsConsoleLegacyRedirectHref("/admin/delivery-ads/commercial-settings"'
    );
    expect(
      read("components/admin/stores/AdminDeliveryAdCommercialSettingsView.tsx")
    ).toContain("/api/admin/delivery-ads/commercial");
  });

  it("T2/T3 — package price & duration go through admin writer API ops", () => {
    const api = read("app/api/admin/delivery-ads/commercial/route.ts");
    expect(api).toContain("update_package");
    expect(api).toContain("adminUpdateDeliveryAdPackagePrice");
    expect(api).toContain("durationDays");
    const writer = read("lib/stores/advertising/delivery-ad-commercial-admin-writer.ts");
    expect(writer).toContain("price_required_to_enable");
  });

  it("T4 — custom package create supported", () => {
    expect(read("app/api/admin/delivery-ads/commercial/route.ts")).toContain("create_package");
    expect(
      read("components/admin/stores/AdminDeliveryAdCommercialSettingsView.tsx")
    ).toContain("create_package");
  });

  it("T5 — disabled package not sellable", () => {
    const pkg: DeliveryAdPackageRow = {
      id: "1",
      productKind: "store_sponsored",
      inventoryKey: "STORES_HOME_FEED",
      code: "7_day",
      displayName: "7",
      durationDays: 7,
      priceAmountMinor: 1000,
      currency: "PHP",
      enabled: false,
      displayOrder: 1,
    };
    expect(
      calculateDeliveryAdCommercialQuote({
        productKind: "store_sponsored",
        inventoryKey: "STORES_HOME_FEED",
        package: pkg,
        placement: {
          productKind: "store_sponsored",
          inventoryKey: "STORES_HOME_FEED",
          sellable: true,
        },
        productEnabled: true,
        acceptingApplications: true,
        partner: {
          membershipId: null,
          active: false,
          advertisingDiscountPercent: 0,
          benefitSnapshot: {},
        },
      })
    ).toEqual({ ok: false, error: "package_disabled" });
  });

  it("T6 — placement sellable authority", () => {
    const api = read("app/api/admin/delivery-ads/commercial/route.ts");
    expect(api).toContain("update_placement");
    expect(api).toContain("adminSetPlacementSellable");
  });

  it("T7 — max/interval exposure authority untouched", () => {
    const ui = read("components/admin/stores/AdminDeliveryAdCommercialSettingsView.tsx");
    expect(ui).not.toMatch(/intervalEvery|maxInsertion|max_insertion/);
    expect(ui).toContain("Exposure (max/interval) policy");
  });

  it("T8/T9 — Partner fee + discount validation path", () => {
    const api = read("app/api/admin/delivery-ads/commercial/route.ts");
    expect(api).toContain("update_partner");
    expect(api).toContain("advertisingDiscountPercent");
    const writer = read("lib/stores/advertising/delivery-ad-commercial-admin-writer.ts");
    expect(writer).toContain("invalid_discount");
  });

  it("T10 — organic ranking untouched", () => {
    const ui = read("components/admin/stores/AdminDeliveryAdCommercialSettingsView.tsx");
    expect(ui).toMatch(/organic ranking/i);
    expect(ui).not.toMatch(/boostOrganic|rankingScore/);
  });

  it("T11 — historical snapshot not mutated by catalog helpers", () => {
    const snap = {
      campaignId: "c",
      productKind: "store_sponsored" as const,
      campaignSource: "OWNER_PAID" as const,
      inventoryKey: "STORES_HOME_FEED",
      packageId: "p",
      packageCode: "7_day",
      packageDisplayName: "7",
      durationDaysSnapshot: 7,
      basePriceMinorSnapshot: 1000,
      partnerMembershipId: null,
      partnerDiscountPercentSnapshot: 0,
      partnerBenefitSnapshot: {},
      finalPayableMinor: 1000,
      currency: "PHP",
      pricedAt: "2026-01-01T00:00:00.000Z",
      commercialStatus: "PRICED" as const,
    };
    expect(assertCampaignCommercialSnapshotImmutable(snap, { ...snap })).toBe(true);
    expect(
      assertCampaignCommercialSnapshotImmutable(snap, { ...snap, finalPayableMinor: 2 })
    ).toBe(false);
  });

  it("T12 — invalid price/duration fail helpers", () => {
    expect(parseDeliveryAdPhpMajorToMinor("-1")).toBeNull();
    expect(parseDeliveryAdPhpMajorToMinor("1.234")).toBeNull();
    // 정수 PHP 만 (Owner 2026-12-02 센타보 없음)
    expect(parseDeliveryAdPhpMajorToMinor("10.50")).toBeNull();
    expect(parseDeliveryAdPhpMajorToMinor("1,050")).toBe(105_000);
    expect(formatDeliveryAdPhpMinor(105_000)).toBe("₱1,050");
    expect(formatDeliveryAdPhpMinor(1050)).toBe("₱11");
  });

  it("T13 — client cannot bypass server commercial validation", () => {
    const api = read("app/api/admin/delivery-ads/commercial/route.ts");
    expect(api).toContain("requireAdminApiUser");
    expect(api).toContain("adminUpdateDeliveryAdPackagePrice");
    expect(api).not.toMatch(/from\("delivery_ad_packages"\).*insert/);
  });

  it("T14 — Korean/customer placement labels map to inventory", () => {
    expect(deliveryAdCommercialPlacementLabel("STORES_HOME_FEED", "ko")).toBe(
      "DIPICK 홈 매장 광고"
    );
    expect(deliveryAdCommercialPlacementLabel("STORES_HOME_HERO", "ko")).toBe(
      "DIPICK 배너 · 홈 상단"
    );
    expect(DELIVERY_AD_COMMERCIAL_PLACEMENT_LABELS.STORES_SEARCH_TOP.ko).toContain("검색");
  });

  it("T15 — responsive / tablet contract markers", () => {
    const ui = read("components/admin/stores/AdminDeliveryAdCommercialSettingsView.tsx");
    expect(ui).toMatch(/sm:grid-cols/);
    expect(ui).toContain("min-w-0");
  });

  it("extension calculator still fail-closed when disabled", () => {
    expect(
      calculateDeliveryAdExtensionQuote({
        policy: {
          extensionEnabled: false,
          additionalDayPriceMinor: 100,
          currency: "PHP",
          minimumExtensionDays: 1,
          maximumExtensionDays: 10,
          extensionUnitDays: 1,
        },
        requestedDays: 2,
        previousEndAtIso: "2026-09-01T00:00:00.000Z",
      })
    ).toEqual({ ok: false, error: "extension_disabled" });
  });

  it("Owner ads UI files not imported by commercial settings", () => {
    const ui = read("components/admin/stores/AdminDeliveryAdCommercialSettingsView.tsx");
    expect(ui).not.toContain("OwnerDeliveryAdsHubView");
    expect(ui).not.toContain("OwnerBannerCreateView");
  });
});

import { applyPartnerAdvertisingDiscountMinor } from "@/lib/stores/advertising/delivery-ad-commercial-contract";
import { assertDeliveryAdMoneyMinor, computeOrderPercentChargeMinor } from "@/lib/stores/advertising/delivery-ad-billing-contract";

describe("정수 PHP 광고 금액 (Owner 2026-12-02 센타보 없음 · docs/audit/cash-whole-php-design-2026-12-02.md 2단계)", () => {
  it("파트너 할인은 정수 PHP 로 내림 → 결제액도 정수 PHP (333 × 15% → 할인 49 · 결제 284)", () => {
    expect(applyPartnerAdvertisingDiscountMinor({ basePriceMinor: 33_300, discountPercent: 15 })).toEqual({ ok: true, finalPayableMinor: 28_400 });
    expect(applyPartnerAdvertisingDiscountMinor({ basePriceMinor: 100_000, discountPercent: 15 })).toEqual({ ok: true, finalPayableMinor: 85_000 });
  });
  it("주문 비율 광고 요금은 정수 PHP 로 내림 (155 × 3.5% = 5.425 → 5)", () => {
    expect(computeOrderPercentChargeMinor({ orderAmountMinor: 15_500, percentageBasisPoints: 350, basisConfigured: true })).toEqual({ ok: true, amountMinor: 500 });
  });
  it("광고 금액 공용 검사는 100 의 배수만", () => {
    expect(assertDeliveryAdMoneyMinor(28_400)).toBe(true);
    expect(assertDeliveryAdMoneyMinor(28_305)).toBe(false);
    expect(assertDeliveryAdMoneyMinor(0)).toBe(true);
  });
});

import { computeBusinessCashFromStorePoints } from "@/lib/stores/advertising/canonical-business-cash-contract";
import { readFileSync as readFileSyncWhole } from "node:fs";

describe("정수 PHP — 재감사 결함 수정 (12-02)", () => {
  it("Coin → Cash 전환은 정수 PHP 로 내림 (0.75 × 1 → 0 · 0.75 × 10 → 7)", () => {
    expect(computeBusinessCashFromStorePoints({ points: 1, ratePesosPerPoint: 0.75 })).toBe(0);
    expect(computeBusinessCashFromStorePoints({ points: 10, ratePesosPerPoint: 0.75 })).toBe(700);
    expect(computeBusinessCashFromStorePoints({ points: 10, ratePesosPerPoint: 1 })).toBe(1000);
  });
  it("DB: 광고 환불 2곳·Coin 전환을 정수 PHP 로 내림 · Apple Cash 상품 CHECK", () => {
    const sql = readFileSyncWhole("supabase/migrations/20271202180000_cash_whole_php_entry_guards.sql", "utf8");
    expect(sql).toContain("v_refund := (floor((v_paid + v_ext_paid) * v_remaining / v_total / 100)::bigint * 100);");
    expect(sql).toContain("v_refund := (floor(v_paid * v_remaining / v_total / 100)::bigint * 100);");
    expect(sql).toContain("v_credit_minor := trunc(p_points * v_policy.rate_pesos_per_point) * 100;");
    expect(sql).toContain("apple_iap_products_cash_whole_php");
  });
});

import { formatAdminPhp, formatAdminPhpMinor } from "@/lib/admin/ui-standard/admin-format";

describe("정수 PHP — 2차 재감사 (12-02)", () => {
  it("관리자 공용 금액 표시도 정수 PHP", () => {
    expect(formatAdminPhp(1234.5)).toBe("₱1,235");
    expect(formatAdminPhp(-0.4)).toBe("₱0");
    expect(formatAdminPhpMinor(33_333)).toBe("₱333");
  });
  it("DB: Coin 전환 미리보기도 실제 전환과 같은 정수 PHP 내림", () => {
    const sql = readFileSyncWhole("supabase/migrations/20271202190000_cash_whole_php_coin_preview.sql", "utf8");
    expect(sql).toContain("v_credit := trunc(v_points * v_policy.rate_pesos_per_point) * 100;");
    expect(sql).toContain("trunc(v_max * v_policy.rate_pesos_per_point) * 100 <= 0");
  });
});
