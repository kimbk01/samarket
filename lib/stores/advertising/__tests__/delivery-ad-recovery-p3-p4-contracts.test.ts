import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { readFileSync } from "node:fs";
import { withCatalogCopy } from "@/lib/i18n/__tests__/support/source-with-catalog-copy";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DELIVERY_AD_ADMIN_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";
import { STORES_SEARCH_TOP_SLOT_POLICY } from "@/lib/stores/advertising/banner-search-top-exposure";
import { launchBannerByInventory } from "@/lib/stores/advertising/delivery-ad-launch-placement-product";

const root = process.cwd();

function read(rel: string) {
  return withCatalogCopy(readFileSync(join(root, rel), "utf8"));
}

describe("Delivery Ads Recovery P3–P4 Admin/Customer contracts", () => {
  it("exposes inventory admin route", () => {
    expect(DELIVERY_AD_ADMIN_ROUTES.inventory).toBe("/admin/advertising/placements?domain=delivery");
    // 광고 설계 v4 7-19 (2026-12-01): 옛 DIPICK 자리 주소는 광고·배너 › 자리·순서로 넘긴다
    expect(read("app/admin/delivery-ads/inventory/page.tsx")).toContain(
      'adsConsoleLegacyRedirectHref("/admin/delivery-ads/inventory"'
    );
  });

  it("Admin section nav is tab-style with separated primary create", () => {
    const nav = read("components/admin/stores/AdminDeliveryAdsSectionNav.tsx");
    expect(nav).toContain("data-admin-delivery-ads-section-nav");
    expect(nav).toContain('data-admin-delivery-ads-nav-layout="tabs-plus-primary"');
    expect(nav).toContain("지면 관리");
    expect(nav).toContain("data-admin-ads-nav-primary-create");
    expect(nav).toContain("디바이 광고 만들기");
    expect(nav).not.toMatch(/className=.*underline/);
    expect(nav).toContain("focus-visible:ring");
    // 어드민 감사 9단계 L4: 안 쓰던 허브·자리·상품 설정 부품 삭제 — 남은 화면만 본다
    for (const f of [
      "components/admin/stores/AdminDeliveryAdPartnerMembershipsView.tsx",
      "components/admin/stores/AdminDeliveryAdBannerStudioView.tsx",
    ]) {
      expect(read(f)).toContain("AdminDeliveryAdsSectionNav");
    }
    // 어드민 감사 9단계 L4: 안 쓰던 배달 광고 상세 부품(AdminDeliveryAdDetailWorkspace) 삭제 — 상세 확인 삭제
  });

  it("Partner page rejects ambiguous underline primary nav and uses selected filters", () => {
    const partner = read("components/admin/stores/AdminDeliveryAdPartnerMembershipsView.tsx");
    expect(partner).toContain("data-admin-partner-filters");
    expect(partner).toContain("<AdminChipButton selected={selected}");
    // P5 (2026-12-05): 「월 회비 자동 결제 미구현」 → 실제 동작(가입 때 1회·30일·자동 연장 없음) 안내
    expect(partner).toContain("Partner 이용료는 가입 신청 때 Cash 에서 한 번 받고 30일 뒤 끝납니다");
    expect(partner).not.toMatch(/className="text-signature underline"/);
  });

  it("Banner Studio has request summary + PC upload pipeline markers", () => {
    const studio = read("components/admin/stores/AdminDeliveryAdBannerStudioView.tsx");
    expect(studio).toContain("data-admin-banner-request-summary");
    expect(studio).toContain("data-admin-banner-pc-upload");
    expect(studio).toContain("/api/admin/delivery-ads/upload-banner-image");
    /** 언어 SSOT S6: 화면 문구(admin_delivery_ads_creative_replace). 이전 기대 「이미지 변경」은 화면에 나오지 않던 대체 문구 */
    expect(studio).toContain("이미지 교체");
    expect(studio).toContain("이미지 삭제");
  });

  // 어드민 감사 9단계 L4: 안 쓰던 배달 광고 상세 부품(AdminDeliveryAdDetailWorkspace) 삭제 — 그 시험 삭제

  it("SEARCH TOP maxBanners is 1", () => {
    expect(STORES_SEARCH_TOP_SLOT_POLICY.maxBanners).toBe(1);
    // 어드민 감사 9단계 L4: 안 쓰던 자리 관리 부품(AdminDeliveryAdInventoryManagementView) 삭제 — 화면 확인 삭제
  });

  it("HOME HERO customer carousel uses launch autoSlideMs + dots UI", () => {
    const hero = launchBannerByInventory("STORES_HOME_HERO");
    expect(hero?.autoSlideMs).toBe(5000);
    expect(hero?.dotsRequired).toBe(true);
    const ui = read("components/stores/home/hub/StoresHomeHeroBanner.tsx");
    expect(ui).toContain("data-stores-home-hero-dots-ui");
    expect(ui).toContain("launchBannerByInventory");
    expect(ui).toContain("onTouchEnd");
  });

  it("P5 Owner primary button + footer gap + tablet width contracts", () => {
    const btn = read("lib/stores/advertising/delivery-ad-owner-ui-presentation.ts");
    expect(btn).toContain("hover:bg-sam-primary-hover");
    expect(btn).toContain("active:scale-[0.99]");
    expect(btn).toContain("focus-visible:ring-2");
    expect(btn).toContain("disabled:opacity-50");
    const footer = read("lib/business/owner-admin-form-keyboard.ts");
    // Owner S-A 2026-11-03: 탭 위 바 = 탭 실제 높이(60 + 홈 원 돌출) 바로 위 · 8px 간격 대신 바 배경색으로 구분
    expect(footer).toContain("bottom-[calc(60px+var(--delivery-home-overhang,0px))]");
    expect(footer).not.toContain("OWNER_ADMIN_FORM_FOOTER_NAV_GAP_PX");
    const hub = read("components/business/owner/ads/OwnerDeliveryAdsHubView.tsx");
    expect(hub).toContain("md:max-w-[min(100%,52rem)]");
    expect(hub).not.toMatch(/max-w-lg/);
  });

  it("DRAFT delete allows owner_sponsored_*_draft audits and uses Dibay Owner confirm modal", () => {
    const writer = read("lib/stores/advertising/owner-store-sponsored-writer.ts");
    const fnStart = writer.indexOf("export async function deleteOwnerSponsoredDraft");
    expect(fnStart).toBeGreaterThan(-1);
    const body = writer.slice(fnStart, fnStart + 2500);
    expect(body).toContain("owner_sponsored_create_draft");
    expect(body).toContain("owner_sponsored_update_draft");
    expect(body).not.toMatch(/return action && !action\.startsWith\("draft_"\);/);
    const hub = read("components/business/owner/ads/OwnerDeliveryAdsHubView.tsx");
    expect(hub).toContain("OwnerStoreAdminConfirmModal");
    expect(hub).not.toContain("window.confirm");
    expect(hub).toContain("common_delete");
    expect(hub).toContain('confirmTone="danger"');
  });
});
