import { describe, expect, it } from "vitest";
import { shouldPrefetchAdminMenuPath } from "@/lib/admin/admin-menu-prefetch";

describe("shouldPrefetchAdminMenuPath", () => {
  it("allows dashboard and whitelist prefixes", () => {
    expect(shouldPrefetchAdminMenuPath("/admin")).toBe(true);
    expect(shouldPrefetchAdminMenuPath("/admin/users")).toBe(true);
    expect(shouldPrefetchAdminMenuPath("/admin/users/x")).toBe(true);
    expect(shouldPrefetchAdminMenuPath("/admin/inbox")).toBe(true);
    expect(shouldPrefetchAdminMenuPath("/admin/stores/orders?x=1")).toBe(true);
  });

  it("rejects other admin leaves", () => {
    expect(shouldPrefetchAdminMenuPath("/admin/settings")).toBe(false);
    expect(shouldPrefetchAdminMenuPath("/admin/ads")).toBe(false);
    expect(shouldPrefetchAdminMenuPath("/philife")).toBe(false);
    expect(shouldPrefetchAdminMenuPath(null)).toBe(false);
  });
});
