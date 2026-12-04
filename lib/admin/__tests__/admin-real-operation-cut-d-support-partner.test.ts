import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ADMIN_BELL_STORE_CHARGES_NOT_FOR_SUPPORT_BADGE,
  ADMIN_REAL_OPERATION_CUT_D_LOCKED,
  CUT_B_C_PRODUCTION_CARRY,
  CUT_D_SUPPORT_REFERENCE_CAPABILITY,
  SUPPORT_OPS_LEGACY_SEPARATION,
  assertAdminRealOperationCutDSupportPartnerHardLock,
} from "@/lib/admin/admin-real-operation-cut-d-support-partner-hard-lock";
import { SUPPORT_REFERENCE_TYPES } from "@/lib/support/support-reference-authority";
import {
  resolveSupportReferenceAdminHref,
  supportInboxHrefForReference,
  supportInboxHrefForStore,
} from "@/lib/support/support-reference-admin-href";
import { SUPPORT_CATEGORY_REGISTRY } from "@/lib/support/support-category-registry";
import { R3_ADMIN_PARTNER_NOT_PRODUCT } from "@/lib/stores/advertising/delivery-ad-admin-r3-presentation";
import { OPS_THREAD_STATE } from "@/lib/admin/admin-real-operation-cut-a-authority-hard-lock";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("CUT D Support + Partner context linkage", () => {
  it("locks anchors + B/C production carry", () => {
    expect(ADMIN_REAL_OPERATION_CUT_D_LOCKED).toBe(true);
    expect(assertAdminRealOperationCutDSupportPartnerHardLock()).toBe(true);
    expect(SUPPORT_OPS_LEGACY_SEPARATION.mergeOpsThreadIntoSupport).toBe(false);
    expect(SUPPORT_OPS_LEGACY_SEPARATION.supportMutatesAds).toBe(false);
    expect(CUT_B_C_PRODUCTION_CARRY.financeProductionE2E).toBe("NOT_PROVEN");
    expect(CUT_B_C_PRODUCTION_CARRY.popupRuntime).toBe("NOT_PROVEN");
    expect(CUT_B_C_PRODUCTION_CARRY.tabletSupportPartner).toBe("NOT_PROVEN");
    expect(ADMIN_BELL_STORE_CHARGES_NOT_FOR_SUPPORT_BADGE).toBe(true);
  });

  it("S9/S16 — Support refs exist; ops/legacy stay separate", () => {
    expect([...SUPPORT_REFERENCE_TYPES]).toEqual(
      expect.arrayContaining([
        "AD_CAMPAIGN",
        "DELIVERY_AD_CAMPAIGN",
        "FEED_AD_REQUEST",
        "PLATFORM_POPUP_OWNER_REQUEST",
        "POINT_CHARGE_REQUEST",
        "BUSINESS_CASH_CHARGE_REQUEST",
        "PARTNER_MEMBERSHIP",
        "COIN_WITHDRAWAL_REQUEST",
      ])
    );
    expect(CUT_D_SUPPORT_REFERENCE_CAPABILITY.FEED_AD).toBe(true);
    expect(CUT_D_SUPPORT_REFERENCE_CAPABILITY.POPUP).toBe(true);
    expect(CUT_D_SUPPORT_REFERENCE_CAPABILITY.COIN_WITHDRAWAL).toBe(true);
    expect(CUT_D_SUPPORT_REFERENCE_CAPABILITY.domainSnapshotDuplication).toBe(false);
    expect(OPS_THREAD_STATE.mergeIntoSupportCases).toBe(false);
    expect(R3_ADMIN_PARTNER_NOT_PRODUCT).toBe(true);
  });

  it("S2/S3/S5/S6/S10 — Admin href resolvers point at canonical screens", () => {
    const adId = "11111111-1111-4111-8111-111111111111";
    expect(resolveSupportReferenceAdminHref("DELIVERY_AD_CAMPAIGN", adId)?.href).toContain(
      `/admin/delivery-ads/${adId}`
    ); // 종류 판정 page (배달 배너/매장 홍보는 원장으로만 안다)
    expect(resolveSupportReferenceAdminHref("FEED_AD_REQUEST", adId)?.href).toContain(
      `/admin/advertising/ads/feed_member/${adId}`
    );
    expect(
      resolveSupportReferenceAdminHref("PLATFORM_POPUP_OWNER_REQUEST", adId)?.href
    ).toContain(`/admin/advertising/ads/popup_owner/${adId}`);
    expect(resolveSupportReferenceAdminHref("POINT_CHARGE_REQUEST", adId)?.href).toContain(
      "/admin/point-charges/"
    );
    expect(
      resolveSupportReferenceAdminHref("COIN_WITHDRAWAL_REQUEST", adId)?.href
    ).toContain(`coinWithdrawalRequestId=${adId}`);
    expect(
      resolveSupportReferenceAdminHref("COIN_WITHDRAWAL_REQUEST", adId)?.href
    ).toContain("#coin-withdrawals");
    expect(supportInboxHrefForReference(adId)).toContain(`search=${adId}`);
    expect(supportInboxHrefForStore(adId)).toContain("filter=OWNER");
  });

  it("category registry only allows known reference types", () => {
    const allowed = new Set(SUPPORT_REFERENCE_TYPES);
    for (const cat of SUPPORT_CATEGORY_REGISTRY) {
      for (const ref of cat.allowedReferenceTypes) {
        expect(allowed.has(ref as (typeof SUPPORT_REFERENCE_TYPES)[number])).toBe(true);
      }
    }
  });

  it("UI wires Support↔Ads and Partner context without mutation ownership", () => {
    const support = read("components/admin/support/AdminSupportPage.tsx");
    expect(support).toContain("resolveSupportCaseContextLinks");
    expect(support).not.toContain("admin_delivery_ad_transition");

    // 어드민 감사 9단계 L4: 옛 배달 광고 상세 부품(AdminDeliveryAdDetailWorkspace)은 쓰는 페이지가 없어 삭제

    const partner = read("components/admin/stores/AdminDeliveryAdPartnerMembershipsView.tsx");
    expect(partner).toContain("data-partner-finance-link");
    expect(partner).toContain("data-partner-support-link");
    expect(partner).toContain("data-partner-store-link");
    expect(partner).toContain("data-partner-ads-link");
  });

  it("S17 — legacy platform inquiry writer removed (410 만 돌려주던 route 삭제 · 재감사 v2 §7)", () => {
    expect(existsSync(join(process.cwd(), "app/api/admin/platform-inquiries/[id]/route.ts"))).toBe(false);
    // 어드민 감사 9단계 L6: 옛 문의 큐 주소 이동 = next.config 이동 표 (config/admin-legacy-redirects.json)
    const rules = JSON.parse(read("config/admin-legacy-redirects.json")) as Array<{ source: string; destination: string }>;
    expect(rules.find((r) => r.source === "/admin/platform-inquiries")?.destination).toBe("/admin/support/archive");
  });
});
