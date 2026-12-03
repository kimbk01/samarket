/**
 * Ads recovery — Approve CTA contrast + Feed→Banner naming + save notice markers.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { describe, expect, it } from "vitest";
import { withCatalogCopy } from "@/lib/i18n/__tests__/support/source-with-catalog-copy";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isAdsTestFixtureLabel } from "@/lib/admin/ads-operator/ads-operator-presentation";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import { adminMenu } from "@/components/admin/admin-menu";

const read = (rel: string) => withCatalogCopy(readFileSync(join(process.cwd(), rel), "utf8"));

describe("ads from-scratch recovery contracts", () => {
  it("Approve CTA uses the Admin primary button (not undefined sam-brand)", () => {
    const src = read("components/admin/stores/AdminDeliveryAdDetailWorkspace.tsx");
    expect(src).toContain('variant={action === "approve" ? "primary" : "secondary"}');
    expect(src).not.toMatch(/action === \"approve\"[\s\S]{0,80}bg-sam-brand/);
  });

  it("Popup and Banner save expose success notice after persist+reload", () => {
    const popup = read("components/admin/platform-popup/AdminPlatformPopupDetailWorkspace.tsx");
    // 어드민 감사 7단계 S5: 저장 결과는 공용 토스트 하나 (화면 자체 안내 줄 없음)
    expect(popup).toContain("useAdminToast()");
    expect(popup).toContain('toast.success(translateBy(language, "admin_saved_list_and_preview_reloaded"))');
    expect(popup).toContain("await load()");
    const banner = read("components/admin/stores/AdminDeliveryAdBannerStudioView.tsx");
    // 어드민 감사 7단계 S5: 저장 결과는 공용 토스트(useAdminToast)로 — 화면 자체 안내 상자 없음
    expect(banner).toContain("toast.success(");
    expect(banner).toContain("배너 소재가 저장되었습니다");
  });

  it("Ads menu uses product axes; Feed labeled as Banner ad", () => {
    // 광고 어드민 통합 (Owner 「권장안대로 승인」 2026-12-01 · 설계 v3 §4): 광고·배너 = 10개 메뉴 그대로 (숨김 legacy 없음)
    const adsKids = (findAdminMenuByKey(adminMenu, "ads")?.children ?? []).map((c) => c.key);
    expect(adsKids).toEqual([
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
      // 어드민 감사 4단계 (2026-12-03): 이벤트 · 앱 진입 묶음 (← 플랫폼 운영)
      "ads-section-events",
      "ads-section-startup",
    ]);
    expect(findAdminMenuByKey(adminMenu, "ads-console-approvals")?.path).toBe("/admin/advertising/approvals");
    const ko = (read("lib/i18n/catalog/admin.ts") + read("lib/i18n/catalog/admin-member-shared.ts"));
    expect(ko).toContain('admin_menu_ads_feed_applications: "피드 배너 신청"');
    expect(ko).toContain('admin_menu_ads_feed: "피드 배너"');
    expect(ko).not.toContain('admin_menu_ads_feed: "배너 광고 집행"');
    expect(ko).not.toContain('admin_menu_ads_feed_applications: "피드 광고 신청"');
  });

  it("test fixture detector catches PROD_ and [테스트]", () => {
    expect(isAdsTestFixtureLabel("[테스트] currency-prod-e2e-1")).toBe(true);
    expect(isAdsTestFixtureLabel("PROD_1788232269830_1x3ydc")).toBe(true);
    expect(isAdsTestFixtureLabel("나의 오른손떡방")).toBe(false);
  });

  // 설계 ads-admin-ssot §6 (2026-11-07): 「control plane defaults to ops data filter」 — 옛 관제 화면(import 0) 삭제로 시험 대상 없음
});
