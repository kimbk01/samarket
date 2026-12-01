/**
 * Product completion — CTA destination UX + surface radio + suppression mapping + Admin nav.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodePlatformPopupOwnerCtaDestination,
  encodePlatformPopupOwnerCtaDestination,
  describePlatformPopupCtaDestination,
} from "@/lib/platform-popup/popup-cta-destination-ux";
import { surfacesFromAdminTargetMode } from "@/lib/platform-popup/admin-surface-target-mode";
import { resolvePlatformPopupSuppressionUxMapping } from "@/lib/platform-popup/popup-suppression-ux-contract";
import { normalizePlatformPopupCta } from "@/lib/platform-popup/cta";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import { adminMenu } from "@/components/admin/admin-menu";

const ROOT = process.cwd();

function readRepo(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

describe("platform popup product completion — CTA SSOT", () => {
  it("encodes store/menu/promotion to canonical CTA storage", () => {
    const store = encodePlatformPopupOwnerCtaDestination({
      kind: "store",
      storeId: "s1",
    });
    expect(store.ok).toBe(true);
    if (store.ok) {
      expect(store.value.ctaType).toBe("store");
      expect(store.value.href).toBe("/stores/s1");
    }

    const menu = encodePlatformPopupOwnerCtaDestination({
      kind: "menu",
      storeId: "s1",
    });
    expect(menu.ok).toBe(true);
    if (menu.ok) {
      expect(menu.value.ctaType).toBe("internal_page");
      expect(menu.value.href).toContain("#menu");
      expect(normalizePlatformPopupCta(menu.value).ok).toBe(true);
    }

    const promo = encodePlatformPopupOwnerCtaDestination({
      kind: "promotion",
      storeId: "s1",
    });
    expect(promo.ok).toBe(true);
    if (promo.ok) {
      expect(promo.value.href).toContain("tab=promo");
    }
  });

  it("round-trips decode for owner destinations", () => {
    expect(
      decodePlatformPopupOwnerCtaDestination({
        ctaType: "store",
        ctaTarget: "s1",
        storeId: "s1",
      })
    ).toBe("store");
    expect(
      decodePlatformPopupOwnerCtaDestination({
        ctaType: "internal_page",
        ctaTarget: "/stores/s1#menu",
        storeId: "s1",
      })
    ).toBe("menu");
    expect(
      decodePlatformPopupOwnerCtaDestination({
        ctaType: "internal_page",
        ctaTarget: "/stores/s1?tab=promo",
        storeId: "s1",
      })
    ).toBe("promotion");
  });

  it("describes CTA without UUID-only primary copy", () => {
    const d = describePlatformPopupCtaDestination({
      ctaType: "store",
      ctaTarget: "uuid-store",
      storeId: "uuid-store",
      storeName: "Cafe Demo",
      lang: "ko",
    });
    expect(d.readable).toContain("Cafe Demo");
    expect(d.readable).not.toBe("uuid-store");
  });
});

describe("platform popup product completion — surface + suppression", () => {
  it("Owner/Admin surface selection maps to save rows", () => {
    expect(surfacesFromAdminTargetMode("GLOBAL")).toEqual(["GLOBAL"]);
    expect(surfacesFromAdminTargetMode("TRADE")).toEqual(["TRADE"]);
  });

  it("CLOSE control primary; frequency owns dismiss; default no footer buttons", () => {
    const m = resolvePlatformPopupSuppressionUxMapping({
      suppressionMode: "TODAY",
      suppressionDurationSeconds: null,
      frequencyMode: "once_per_day",
    });
    expect(m.closeControlPrimary).toBe(true);
    expect(m.dismissWrites).toBe("TODAY");
    expect(m.userFacingButtons).toEqual([]);
    expect(m.todayCalendar).toBe("Asia/Manila_local_day_end");
  });
});

describe("platform popup product completion — Admin IA", () => {
  it("팝업 = 광고 종류 — 광고·배너 › 전체 광고 (광고 어드민 통합 2026-12-01 · 설계 v3 §4)", () => {
    expect(findAdminMenuByKey(adminMenu, "promotion-popup")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "ads-popups-popup")).toBeUndefined();
    const ads = findAdminMenuByKey(adminMenu, "ads");
    expect(ads?.children?.[0]?.key).toBe("ads-advertising-workspace");
    expect(findAdminMenuByKey(ads?.children ?? [], "ads-console-all")?.matchPaths).toContain("/admin/platform-popup/");
    expect(findAdminMenuByKey(adminMenu, "delivery-ads-control")).toBeUndefined();
  });

  it("popup list route → 전체 광고(종류 팝업) · 목록 화면 부품은 그대로", () => {
    const page = readRepo("app/admin/platform-popup/page.tsx");
    expect(page).toContain('adsConsoleLegacyRedirectHref("/admin/platform-popup"');
    expect(page).not.toContain("/admin/advertising/operations");
    const list = readRepo("components/admin/platform-popup/AdminPlatformPopupListPage.tsx");
    expect(list).toContain("use client");
    expect(list).toContain("AdminActionButton");
  });

  it("workspace locks section order copy and GLOBAL label", () => {
    const detail = readRepo(
      "components/admin/platform-popup/AdminPlatformPopupDetailWorkspace.tsx"
    );
    expect(detail).toContain("data-admin-popup-surface-select");
    expect(detail).toContain("toggleAdminSurfaceSelection");
    expect(detail).toContain("admin_platform_popup_action_approve_active");
    expect(detail).toContain("admin_platform_popup_placement_system_note");
    expect(detail).toContain("data-admin-popup-preview-sticky");
    expect(detail).not.toMatch(/메신저·통화·관리자·오너 운영/);
    const surfaces = readRepo("lib/platform-popup/admin-surface-target-mode.ts");
    expect(surfaces).toContain("전체 — 홈·정보 공유·모임·마켓·DIPICK·내정보");
    const preview = readRepo("components/admin/platform-popup/AdminPlatformPopupPreview.tsx");
    expect(preview).toContain("DibayPopupAd");
    // Landscape deny marker (CUT 1 geometry) — not a soft "note".
    expect(preview).toContain("data-admin-popup-preview-landscape-deny");
  });

  it("Owner apply uses surface multi-select + CTA kinds + requestId recovery", () => {
    const apply = readRepo("components/business/owner/ads/OwnerPlatformPopupApplyView.tsx");
    expect(apply).toContain("data-owner-popup-surface-select");
    expect(apply).toContain("toggleAdminSurfaceSelection");
    expect(apply).toContain("data-owner-popup-cta-radio");
    expect(apply).toContain("requestId");
    expect(apply).toContain("data-owner-popup-visible-crop");
    expect(apply).toContain("data-owner-popup-submit-confirm");
    expect(apply).not.toMatch(/setSurfaces\(\(prev\)/);
  });
});
