import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ADMIN_BELL_STORE_CHARGES_NOT_FOR_ADS_OR_CASH_QUEUE,
  ADS_DOMAIN_SEPARATION,
  CUT_B_PRODUCTION_CARRY,
  DELIVERY_AD_APPLICATION_EXECUTION_VERDICT,
  DELIVERY_AD_PAYMENT_NEVER_ACTIVATES,
  assertAdminRealOperationCutCAdsOperationHardLock,
} from "@/lib/admin/admin-real-operation-cut-c-ads-operation-hard-lock";
import { DELIVERY_AD_APPLICATION_ID_EQUALS_EXECUTION_ID } from "@/lib/admin/admin-real-operation-cut-a-authority-hard-lock";
import { ownerActionTargetLifecycle } from "@/lib/stores/advertising/owner-store-sponsored-contract";
import { deliveryAdPolicyScreenHref } from "@/lib/stores/advertising/delivery-ad-placement-language";
import { evaluateStoreSponsoredCampaignGates } from "@/lib/stores/advertising/store-sponsored-exposure-eligibility";
import { mapAdminDeliveryAdActionQueuePresentation } from "@/lib/stores/advertising/delivery-ad-admin-action-queue-presentation";
import { getAdminDeliveryAdRequiredDecisionPresentation } from "@/lib/stores/advertising/delivery-ad-admin-required-decision";
import { R3_ADMIN_PARTNER_NOT_PRODUCT } from "@/lib/stores/advertising/delivery-ad-admin-r3-presentation";
import { DELIVERY_AD_PRODUCT_KEYS } from "@/lib/stores/advertising/delivery-ad-product-registry";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("CUT C Ads operation close", () => {
  it("locks anchors + CUT B production carry", () => {
    expect(assertAdminRealOperationCutCAdsOperationHardLock()).toBe(true);
    expect(DELIVERY_AD_APPLICATION_EXECUTION_VERDICT).toBe("KEEP_CURRENT");
    expect(DELIVERY_AD_APPLICATION_ID_EQUALS_EXECUTION_ID).toBe(true);
    expect(DELIVERY_AD_PAYMENT_NEVER_ACTIVATES).toBe(true);
    expect(ADMIN_BELL_STORE_CHARGES_NOT_FOR_ADS_OR_CASH_QUEUE).toBe(true);
    expect(CUT_B_PRODUCTION_CARRY.financeProductionE2E).toBe("NOT_PROVEN");
    expect(CUT_B_PRODUCTION_CARRY.coinProductionEarn).toBe("NOT_PROVEN");
    expect(CUT_B_PRODUCTION_CARRY.saleRecognitionEnv).toBe("NOT_PROVEN");
  });

  it("A1/A11 — Owner submit → SUBMITTED; payment never ACTIVE", () => {
    expect(ownerActionTargetLifecycle("submit")).toBe("SUBMITTED");
    expect(ownerActionTargetLifecycle("submit")).not.toBe("ACTIVE");
    const actions = read("app/api/me/stores/[storeId]/delivery-ads/[campaignId]/actions/route.ts");
    // V3-04: 제출 = 캐시 차감 + 전이 원자 함수 1번 (route → writer secureBusinessCash → owner_submit_delivery_ad_with_business_cash).
    expect(actions).toContain("secureBusinessCash");
    expect(actions).toContain("atomic_submit_rpc_missing");
    expect(read("lib/stores/advertising/owner-store-sponsored-writer.ts")).toContain("ownerSubmitDeliveryAdWithBusinessCash");
    expect(read("lib/stores/advertising/owner-banner-writer.ts")).toContain("ownerSubmitDeliveryAdWithBusinessCash");
  });

  it("A2/A10 — Delivery billing is Cash-only (no Point/Coin spend path)", () => {
    const actions = read("app/api/me/stores/[storeId]/delivery-ads/[campaignId]/actions/route.ts");
    expect(actions).not.toMatch(/spendUserPoints|debitCoin|store_economic_point.*spend/);
    // 차감은 원자 함수 안의 canonical Business Cash 지출(business_cash_delivery_ad_spend)만.
    expect(read("lib/stores/advertising/canonical-business-cash-writer.ts")).toContain("OWNER_SUBMIT_DELIVERY_AD_WITH_BC_RPC");
  });

  it("A3/A15 — Admin CTA consumes canonical presentation", () => {
    // 어드민 감사 9단계 L4: 안 쓰던 배달 광고 상세·대기열·허브·재무 대기 부품 삭제 — 부품 파일 확인 삭제, 순수 함수 확인은 유지
    const rd = getAdminDeliveryAdRequiredDecisionPresentation("UNDER_REVIEW");
    expect(rd.decisionRequired).toBe(true);
    expect(rd.primaryReviewActions).toContain("approve");
    const aq = mapAdminDeliveryAdActionQueuePresentation({
      productKind: "store_sponsored",
      lifecycleStatus: "SUBMITTED",
    });
    expect(aq.cta).toBe("review");
  });

  it("A4/A5 — eligibility requires ACTIVE; PAUSED_ADMIN fails", () => {
    const base = {
      id: "c1",
      storeId: "s1",
      placement: "stores_home" as const,
      title: "t",
      headline: "h",
      bodyCopy: null,
      imageUrl: null,
      startAt: "2020-01-01T00:00:00.000Z",
      endAt: "2099-01-01T00:00:00.000Z",
      isActive: true,
      reviewStatus: "APPROVED" as const,
      inventoryKeys: ["STORES_HOME_FEED" as const],
      campaignSource: "OWNER_PAID",
      fundingStatus: "FUNDED" as const,
    };
    const nowMs = Date.parse("2026-01-01T00:00:00.000Z");
    const active = evaluateStoreSponsoredCampaignGates({
      campaign: { ...base, lifecycleStatus: "ACTIVE" },
      surface: "STORES_HOME_FEED",
      nowMs,
    });
    expect(active.ok).toBe(true);
    const paused = evaluateStoreSponsoredCampaignGates({
      campaign: { ...base, lifecycleStatus: "PAUSED_ADMIN", isActive: false },
      surface: "STORES_HOME_FEED",
      nowMs,
    });
    expect(paused.ok).toBe(false);
    expect(paused.reasons).toContain("campaign_ACTIVE");
  });

  it("A8/A9 — placement preview + CROSS_LINK config; SEARCH_TOP inventory link", () => {
    // 어드민 감사 9단계 L4: 안 쓰던 배달 광고 상세·대기열·허브·재무 대기 부품 삭제 — 부품 파일 확인 삭제, 순수 함수 확인은 유지
    expect(deliveryAdPolicyScreenHref("STORES_HOME_FEED")).toBe("/admin/stores-home-shelves");
    expect(deliveryAdPolicyScreenHref("STORES_CATEGORY_FEED")).toBe(
      "/admin/stores-category-policy"
    );
    expect(deliveryAdPolicyScreenHref("STORES_SEARCH_TOP")).toBe(
      "/admin/advertising/placements?domain=delivery"
    );
    expect(ADS_DOMAIN_SEPARATION.homeCategoryAdsMayWriteComposition).toBe(false);
  });

  it("A12 — 410 만 돌려주던 옛 쓰기 route 는 삭제 (재감사 v2 §7)", () => {
    expect(existsSync(join(process.cwd(), "app/api/admin/store-paid-ads/route.ts"))).toBe(false);
    expect(existsSync(join(process.cwd(), "app/api/admin/store-banner-ads/route.ts"))).toBe(false);
  });

  it("A13/A14 — Feed and Popup remain separate; Partner not product", () => {
    expect(ADS_DOMAIN_SEPARATION.deliverySharedWithFeed).toBe(false);
    expect(ADS_DOMAIN_SEPARATION.deliverySharedWithPopup).toBe(false);
    expect(R3_ADMIN_PARTNER_NOT_PRODUCT).toBe(true);
    expect([...DELIVERY_AD_PRODUCT_KEYS]).not.toContain("partner");
    expect(read("lib/ads/feed-ad-request-point-flow.ts")).toMatch(/point|Point|HOLD|CAPTURE/);
    // ADS-13 — popup submit debits Business Cash inside owner_submit_platform_popup_request (one TX).
    expect(read("lib/platform-popup/owner-request-writer.ts")).toContain(
      "OWNER_SUBMIT_PLATFORM_POPUP_REQUEST_RPC"
    );
    expect(
      read("supabase/migrations/20270604150100_platform_popup_owner_submit_atomic.sql")
    ).toContain("business_cash_delivery_ad_spend");
  });

  it("bell boundary — 처리 대기 레지스트리는 매장 포인트 충전 요청을 센다", () => {
    // 어드민 감사 9단계 L4: 안 쓰던 배달 광고 상세·대기열·허브·재무 대기 부품 삭제 — 부품 파일 확인 삭제, 순수 함수 확인은 유지
    expect(read("lib/admin/admin-action-queue.ts")).toContain("store_point_charge_requests");
  });
});
