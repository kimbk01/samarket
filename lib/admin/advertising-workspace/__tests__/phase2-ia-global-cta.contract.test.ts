/**
 * PHASE 2 — Ads Control UX: sidebar-only global IA + mode header CTA policy.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function read(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

describe("PHASE 2 Admin Ads IA / global CTA normalization", () => {
  // 어드민 감사 9단계 L4: 옛 광고 작업 화면(AdminAdvertisingWorkspace)·자리 관리 부품은 쓰는 페이지가 없어 삭제
  it("does not render duplicate 7-leaf AuthorityNav in Ads content surfaces", () => {
    expect(() => read("components/admin/ads/AdminAdvertisingAuthorityNav.tsx")).toThrow();
    const products = read("app/admin/advertising/products/page.tsx");
    expect(products).not.toMatch(/AdminAdvertisingAuthorityNav/);
    expect(products).not.toMatch(/data-admin-advertising-authority-nav/);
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
