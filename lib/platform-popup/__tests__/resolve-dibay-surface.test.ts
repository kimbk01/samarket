import { describe, expect, it } from "vitest";
import {
  isPlatformPopupAdvertisingSurface,
  resolveDibaySurface,
} from "@/lib/platform-popup/resolve-dibay-surface";
import {
  isPlatformPopupAdminCriticalPath,
  isPlatformPopupOwnerCriticalPath,
} from "@/lib/platform-popup/popup-critical-path-gates";
import { expandPlatformPopupGlobalSurfaces } from "@/lib/platform-popup/surfaces";
import { PLATFORM_POPUP_ADMIN_SURFACE_MODE_OPTIONS } from "@/lib/platform-popup/admin-surface-target-mode";

describe("resolveDibaySurface — surface SSOT (Admin/Owner selectable)", () => {
  it("maps COMMUNITY / TRADE / DELIVERY / MYPAGE", () => {
    expect(resolveDibaySurface("/philife")).toBe("COMMUNITY");
    expect(resolveDibaySurface("/market")).toBe("TRADE");
    expect(resolveDibaySurface("/stores")).toBe("DELIVERY");
    expect(resolveDibaySurface("/mypage")).toBe("MYPAGE");
  });

  it("maps ADMIN as advertising surface (not always-excluded)", () => {
    expect(resolveDibaySurface("/admin")).toBe("ADMIN");
    expect(resolveDibaySurface("/admin/platform-popup")).toBe("ADMIN");
    expect(isPlatformPopupAdvertisingSurface("ADMIN")).toBe(true);
  });

  it("maps Delivery Owner as DELIVERY_OWNER (not OWNER_OPS)", () => {
    expect(resolveDibaySurface("/stores/owner")).toBe("DELIVERY_OWNER");
    expect(resolveDibaySurface("/stores/owner/orders")).toBe("DELIVERY_OWNER");
    expect(resolveDibaySurface("/my/business")).toBe("DELIVERY_OWNER");
    expect(isPlatformPopupAdvertisingSurface("DELIVERY_OWNER")).toBe(true);
  });

  it("Admin finance paths are critical PAYMENT, not ADMIN ads", () => {
    expect(resolveDibaySurface("/admin/finance")).toBe("PAYMENT");
    expect(resolveDibaySurface("/admin/store-settlements")).toBe("PAYMENT");
    expect(isPlatformPopupAdminCriticalPath("/admin/point-charges")).toBe(true);
  });

  it("Owner finance/ads/settlements are critical PAYMENT", () => {
    expect(resolveDibaySurface("/stores/owner/finance")).toBe("PAYMENT");
    expect(resolveDibaySurface("/stores/owner/settlements")).toBe("PAYMENT");
    expect(resolveDibaySurface("/stores/owner/ads")).toBe("PAYMENT");
    expect(isPlatformPopupOwnerCriticalPath("/stores/owner/ads/new")).toBe(true);
  });

  it("excludes MESSENGER / ORDER_CRITICAL / CALL", () => {
    // Owner 2026-12-01: telRING 목록은 광고 자리(TELRING), 대화방·하위 화면은 계속 MESSENGER
    expect(resolveDibaySurface("/community-messenger")).toBe("TELRING");
    expect(resolveDibaySurface("/community-messenger/rooms/abc")).toBe("MESSENGER");
    expect(resolveDibaySurface("/moim")).toBe("MOIM");
    expect(resolveDibaySurface("/moim/abc")).toBe("MOIM");
    expect(resolveDibaySurface("/philife")).toBe("COMMUNITY");
    expect(resolveDibaySurface("/stores/cart")).toBe("ORDER_CRITICAL");
    expect(resolveDibaySurface("/market", { callIncoming: true })).toBe("CALL");
    expect(isPlatformPopupAdvertisingSurface("MESSENGER")).toBe(false);
  });

  it("G-3: GLOBAL expands to the contract consumer surfaces — 홈 추가 2026-11-09 (Owner/Admin by explicit selection only)", () => {
    expect([...expandPlatformPopupGlobalSurfaces()]).toEqual(["HOME", "COMMUNITY", "MOIM", "TRADE", "DELIVERY", "MYPAGE"]);
  });

  it("Admin/Owner placement exposes GLOBAL + seven multi-select domains (HOME 2026-11-09)", () => {
    expect(PLATFORM_POPUP_ADMIN_SURFACE_MODE_OPTIONS.map((o) => o.mode)).toEqual([
      "GLOBAL",
      "HOME",
      "COMMUNITY",
      "MOIM",
      "TRADE",
      "DELIVERY",
      "TELRING",
      "DELIVERY_OWNER",
      "ADMIN",
      "MYPAGE",
    ]);
  });
});
