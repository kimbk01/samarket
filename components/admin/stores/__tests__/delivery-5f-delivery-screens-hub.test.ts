/**
 * 5-F 「배달 화면 구성」 허브 — 라우트·접근표·재사용·리다이렉트 계약.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveAdminRouteAccess } from "@/lib/admin/access/admin-route-access";
import { ADMIN_UI_STANDARD_SCREENS } from "@/lib/admin/ui-standard/admin-ui-standard-screens";
import { DELIVERY_SCREENS_TABS } from "@/components/admin/stores/delivery-screens/delivery-screens-status";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

describe("5-F 배달 화면 구성 허브", () => {
  it("라우트 · 접근표 · UI 표준 화면 등록", () => {
    expect(existsSync(path.join(process.cwd(), "app/admin/delivery-screens/page.tsx"))).toBe(true);
    const access = resolveAdminRouteAccess("/admin/delivery-screens?tab=browse");
    expect(access.matched).toBe(true);
    expect(access.requirement).toEqual({ kind: "any_admin" });
    expect(ADMIN_UI_STANDARD_SCREENS.delivery).toContain("/admin/delivery-screens");
  });

  it("탭 4개 = 홈 화면 · 업종 목록 화면 · 업종 분류 · 배달 오픈 관리 (주소 ?tab=) — 고객 메뉴는 별도 「메뉴 관리」", () => {
    /** v6 — 메뉴 구성은 `/admin/delivery-menus` 단독 화면 (배달 화면 구성과 섞지 않음) */
    expect(DELIVERY_SCREENS_TABS.map((t) => t.id)).toEqual(["home", "browse", "taxonomy", "launch"]);
    expect(existsSync(path.join(process.cwd(), "app/admin/delivery-menus/page.tsx"))).toBe(true);
    const hub = read("components/admin/stores/delivery-screens/AdminDeliveryScreensHub.tsx");
    expect(hub).toContain('defaultValue="home"');
    expect(hub).not.toContain("syncUrl={false}");
  });

  it("기존 편집기·패널·업종 관리 컴포넌트를 재사용 (새 저장 API 없음)", () => {
    const home = read("components/admin/stores/delivery-screens/DeliveryScreensHomeTab.tsx");
    expect(home).toContain("AdminStoresHomeShelvesEditor");
    expect(home).toContain("AdminDeliveryAdHomePolicyPanel");
    expect(home).toContain("DELIVERY_AD_ADMIN_ROUTES.firstPartyNew");
    const browse = read("components/admin/stores/delivery-screens/DeliveryScreensBrowseTab.tsx");
    expect(browse).toContain("AdminStoresCategoryPolicyEditor");
    const taxonomy = read("components/admin/stores/delivery-screens/DeliveryScreensTaxonomyTab.tsx");
    expect(taxonomy).toContain("AdminStoreTaxonomyManager");
    for (const f of [home, browse, taxonomy]) {
      expect(f).not.toMatch(/method:\s*"(PUT|POST|PATCH|DELETE)"/);
    }
    /** 기존 화면도 같은 편집기로 계속 동작 */
    expect(read("components/admin/stores/AdminStoresHomeShelvesPage.tsx")).toContain("<AdminStoresHomeShelvesEditor />");
    expect(read("components/admin/stores/AdminStoresCategoryPolicyPage.tsx")).toContain("<AdminStoresCategoryPolicyEditor />");
    /** 업종 정책 편집기는 현재 경로에 쿼리를 쓴다 (허브 tab 보존) */
    expect(read("components/admin/stores/AdminStoresCategoryPolicyPage.tsx")).toContain("router.replace(`${pathname}");
  });

  it("/admin/advertising/direct/delivery → 광고 등록 › DIPICK 배너 (광고 어드민 통합 2026-12-01 · 같은 생성 화면)", () => {
    const page = read("app/admin/advertising/direct/delivery/page.tsx");
    expect(page).toContain('adsConsoleLegacyRedirectHref("/admin/advertising/direct/delivery"');
    expect(page).not.toContain("AdminAdsDirectDeliveryCreateView");
    // 설계 v4 §6-5: 광고 등록 = 자리 먼저 폼 하나 — DIPICK 자리는 기존 first-party 만들기 경로로 저장
    expect(read("lib/admin/ads-console/new-kinds.ts")).toContain('dipick_home_hero: { formKind: "delivery_banner"');
    expect(read("lib/admin/ads-console/server/update-writers.ts")).toContain("/api/admin/delivery-ads/first-party");
  });
});
