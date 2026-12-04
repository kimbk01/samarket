import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 쓰는 코드를 실행한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DELIVERY_AD_ADMIN_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";
import { listAllPlacementMapRows } from "@/lib/admin/placement-map-read-model";

function read(rel: string) {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

describe("ARO-OPS-UX-002-B5 ads / exposure control plane", () => {
  it("read-model exists (API·옛 UI 없음) without new ads SSOT/mutation", () => {
    expect(existsSync(resolve(process.cwd(), "lib/admin/ads-control-plane/load-ads-control-plane.ts"))).toBe(
      true
    );
    // 어드민 재감사 v2 §7 (2026-12-04): 호출처 0 인 API 삭제 — 읽기 모델은 서버 페이지가 직접 쓴다
    expect(existsSync(resolve(process.cwd(), "app/api/admin/ads-control-plane/route.ts"))).toBe(false);
    // 설계 ads-admin-ssot §6 (2026-11-07): 옛 관제 UI(import 0) 삭제 — 읽기 모델은 원장 화면이 쓴다
    expect(existsSync(resolve(process.cwd(), "components/admin/ads/AdminAdsExposureControlPlane.tsx"))).toBe(
      false
    );
    // 어드민 감사 9단계 L4: 연결된 화면이 없던 옛 광고 작업 화면(AdminAdvertisingWorkspace)도 삭제
    expect(existsSync(resolve(process.cwd(), "components/admin/ads/AdminAdvertisingWorkspace.tsx"))).toBe(false);

    const loader = read("lib/admin/ads-control-plane/load-ads-control-plane.ts");
    expect(loader).toContain("listDeliveryAdAdminActionQueue");
    expect(loader).toContain("feed_ad_requests");
    expect(loader).toContain("platform_popup_owner_requests");
    expect(loader).toContain('currency: "CASH"');
    expect(loader).toContain('currency: "POINT"');
    expect(loader).toContain("listAllPlacementMapRows");
    expect(loader).not.toMatch(/\.(insert|update|delete|upsert)\(/);
    expect(loader).not.toMatch(/CREATE TABLE|unified_campaign/i);

  });

  it("Control Plane owns /admin/delivery-ads; Delivery hub is /manage (no dual mount)", () => {
    // Owner Policy LOCK: PUBLIC control hub redirects to advertising workspace
    // 어드민 감사 9단계 L6: 이동만 하던 화면은 next.config 이동 표(config/admin-legacy-redirects.json) 한 곳
    expect(existsSync(resolve(process.cwd(), "app/admin/delivery-ads/page.tsx"))).toBe(false);
    const legacy = JSON.parse(read("config/admin-legacy-redirects.json")) as Array<{ source: string; destination: string; permanent: boolean }>;
    expect(legacy.find((r) => r.source === "/admin/delivery-ads")).toMatchObject({ destination: "/admin/advertising", permanent: false });

    // 광고 어드민 통합 (2026-12-01 · 설계 v3 §4): 옛 배달 운영 목록 → 전체 광고(DIPICK) 로 넘김 · 화면 하나
    const managePage = read("app/admin/delivery-ads/manage/page.tsx");
    expect(managePage).toContain('adsConsoleLegacyRedirectHref("/admin/delivery-ads/manage"');
    expect(managePage).not.toContain("AdminAdsExposureControlPlane");

    // 어드민 감사 9단계 L4: 옛 배달 광고 관제 부품(AdminDeliveryAdsControlPlane)은 쓰는 화면이 없어 삭제
    expect(existsSync(resolve(process.cwd(), "components/admin/stores/AdminDeliveryAdsControlPlane.tsx"))).toBe(false);

    // 어드민 재감사 v2 §7 (2026-12-04): 런타임 링크는 이동 주소가 아니라 도착 화면을 쓴다
    expect(DELIVERY_AD_ADMIN_ROUTES.control).toBe("/admin/advertising");
    expect(DELIVERY_AD_ADMIN_ROUTES.hub).toBe("/admin/advertising/ads?domain=delivery");
    expect(existsSync(resolve(process.cwd(), "app/admin/ads-v2"))).toBe(false);
  });

  it("keeps Partner / promote separation and billing currency hard rules", () => {
    const loader = read("lib/admin/ads-control-plane/load-ads-control-plane.ts");
    expect(loader).toContain("currency: \"CASH\"");
    expect(loader).toContain("currency: \"POINT\"");
    expect(loader).toMatch(/결제·승인·실제 노출|Payment, approval, and exposure/);
    expect(loader).toMatch(/피드 광고는 Point|Feed Ads bill in Point/);
    expect(loader).toMatch(/거래 홍보는 Point|Trade promote uses Point/);
  });

  it("placement map registry is non-empty and used", () => {
    expect(listAllPlacementMapRows().length).toBeGreaterThan(0);
    // F4 pending deeplink SSOT = action-queue registry (AdminDashboardPage listHref).
    expect(read("lib/admin/admin-action-queue-registry.ts")).toContain(
      "/admin/advertising/applications?kind=feed_member&status=pending"
    );
    expect(read("lib/admin/admin-action-queue-registry.ts")).toContain(
      "/admin/support?filter=ACTIONABLE#action-required"
    );
  });
});
