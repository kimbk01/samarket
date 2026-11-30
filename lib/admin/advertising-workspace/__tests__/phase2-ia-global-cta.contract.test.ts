/**
 * PHASE 2 — Ads Control UX: sidebar-only global IA + mode header CTA policy.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "@/lib/i18n/messages";
import { advertisingWorkspaceHeaderCtas } from "@/components/admin/ads/AdminAdvertisingWorkspace";

function read(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

describe("PHASE 2 Admin Ads IA / global CTA normalization", () => {
  it("does not render duplicate 7-leaf AuthorityNav in Ads content surfaces", () => {
    expect(() =>
      read("components/admin/ads/AdminAdvertisingAuthorityNav.tsx")
    ).toThrow();
    const workspace = read("components/admin/ads/AdminAdvertisingWorkspace.tsx");
    const placements = read("components/admin/ads/AdminAdsPlacementManagementView.tsx");
    const products = read("app/admin/advertising/products/page.tsx");
    for (const src of [workspace, placements, products]) {
      expect(src).not.toMatch(/AdminAdvertisingAuthorityNav/);
      expect(src).not.toMatch(/data-admin-advertising-authority-nav/);
    }
  });

  it("keeps local status/family filter hooks in Workspace (not global IA)", () => {
    const workspace = read("components/admin/ads/AdminAdvertisingWorkspace.tsx");
    expect(workspace).toContain('data-shell-status-tabs="1"');
    expect(workspace).toContain('data-shell-family-tabs="1"');
    expect(workspace).toContain('t("admin_ads_manage_2")');
    expect(MESSAGES.ko.admin_ads_manage_2).toBe("관리 ▼");
  });

  it("header CTA policy: register only on all; placements on all+operations", () => {
    expect(advertisingWorkspaceHeaderCtas("all")).toEqual({
      showRegister: true,
      showPlacementsLink: true,
    });
    expect(advertisingWorkspaceHeaderCtas("operations")).toEqual({
      showRegister: false,
      showPlacementsLink: true,
    });
    for (const mode of ["boosts", "applications", "history"] as const) {
      expect(advertisingWorkspaceHeaderCtas(mode)).toEqual({
        showRegister: false,
        showPlacementsLink: false,
      });
    }
  });

  it("sidebar owns the 10 PUBLIC ads leaves (광고 어드민 통합 2026-12-01 · 설계 v3 §4)", () => {
    const menu = read("components/admin/admin-menu.ts");
    for (const p of [
      "/admin/advertising",
      "/admin/advertising/ads",
      "/admin/advertising/approvals",
      "/admin/advertising/new",
      "/admin/advertising/products",
      "/admin/advertising/placements",
      "/admin/advertising/sanctions",
      "/admin/advertising/payments",
      "/admin/advertising/charges",
      "/admin/advertising/history",
    ]) {
      expect(menu).toContain(`path: "${p}"`);
    }
    for (const p of ["/admin/advertising/boosts", "/admin/advertising/applications", "/admin/advertising/operations"]) {
      expect(menu).not.toContain(`path: "${p}"`);
    }
  });
});
