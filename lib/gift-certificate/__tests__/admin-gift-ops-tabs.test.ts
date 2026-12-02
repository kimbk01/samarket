import { describe, expect, it } from "vitest";
import {
  ADMIN_GIFT_OPS_TABS,
  buildAdminGiftOpsHref,
  legacyGiftPathToOpsHref,
  parseAdminGiftOpsTab,
} from "@/lib/gift-certificate/admin-gift-ops-tabs";

describe("admin-gift-ops-tabs (플랫폼 감사 v3 §3-4 — 탭 8개)", () => {
  it("exposes eight flat tabs", () => {
    expect(ADMIN_GIFT_OPS_TABS).toEqual([
      "dashboard",
      "products",
      "applications",
      "instances",
      "usage",
      "settlement",
      "history",
      "audit",
    ]);
  });

  it("maps legacy tabs and builds canonical hrefs", () => {
    expect(parseAdminGiftOpsTab("summary")).toBe("dashboard");
    expect(parseAdminGiftOpsTab("redemptions")).toBe("usage");
    expect(parseAdminGiftOpsTab("ledger", { ledger: "settlement" })).toBe("settlement");
    expect(parseAdminGiftOpsTab("money")).toBe("history");
    expect(parseAdminGiftOpsTab("recovery")).toBe("history");
    expect(parseAdminGiftOpsTab("products", { products: "applications" })).toBe("applications");
    expect(parseAdminGiftOpsTab("applications")).toBe("applications");
    expect(buildAdminGiftOpsHref({ tab: "finance", finance: "external" })).toContain("tab=history");
    expect(buildAdminGiftOpsHref({ tab: "finance", finance: "external" })).toContain("finance=external");
    expect(buildAdminGiftOpsHref({ tab: "products", products: "applications", extra: { id: "a1" } })).toBe(
      "/admin/gift-certificates?tab=applications&id=a1"
    );
    const href = legacyGiftPathToOpsHref("cash-outs", new URLSearchParams("id=abc"));
    expect(href).toContain("tab=history");
    expect(href).toContain("finance=external");
    expect(href).toContain("id=abc");
    expect(legacyGiftPathToOpsHref("applications", new URLSearchParams())).toContain("tab=applications");
  });
});
