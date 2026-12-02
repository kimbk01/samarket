import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkDeliveryBottomNavHref,
  DELIVERY_BOTTOM_NAV_ALLOWED_PATHS,
} from "@/lib/delivery/delivery-bottom-nav-href";
import { composeDeliveryBottomNavDisplayTabs } from "@/lib/main-menu/delivery-bottom-nav-layout";

const APP_DIR = join(process.cwd(), "app");

/** `app/` 의 page 파일 → URL 경로 (라우트 그룹 `(x)` 제거, 동적 세그먼트 제외). */
function collectStaticPageRoutes(dir: string, segs: string[], out: Set<string>): void {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name.startsWith("[") || name.startsWith("@") || name.startsWith("_") || name === "api") continue;
      const next = /^\(.+\)$/.test(name) ? segs : [...segs, name];
      collectStaticPageRoutes(full, next, out);
    } else if (/^page\.(tsx|ts|jsx|js)$/.test(name)) {
      out.add(segs.length ? `/${segs.join("/")}` : "/");
    }
  }
}

describe("delivery bottom nav href check (연동-1)", () => {
  const routes = new Set<string>();
  collectStaticPageRoutes(APP_DIR, [], routes);

  it("every allowed path is a real app page", () => {
    expect(existsSync(APP_DIR)).toBe(true);
    for (const p of DELIVERY_BOTTOM_NAV_ALLOWED_PATHS) {
      expect(routes.has(p), `missing app route for ${p}`).toBe(true);
    }
  });

  it("accepts the fixed delivery 5-tab hrefs (incl. query)", () => {
    for (const tab of composeDeliveryBottomNavDisplayTabs(null)) {
      const r = checkDeliveryBottomNavHref(tab.href);
      expect(r.ok, tab.href).toBe(true);
    }
  });

  it("accepts the stored hrefs from the audit snapshot", () => {
    for (const h of ["/my/store-orders", "/stores/cart", "/philife", "/my/business", "/mypage"]) {
      expect(checkDeliveryBottomNavHref(h).ok, h).toBe(true);
    }
  });

  it("rejects empty, external and unknown routes", () => {
    expect(checkDeliveryBottomNavHref("")).toEqual({ ok: false, error: "href_required" });
    expect(checkDeliveryBottomNavHref(null)).toEqual({ ok: false, error: "href_required" });
    expect(checkDeliveryBottomNavHref("https://example.com")).toEqual({ ok: false, error: "href_not_internal" });
    expect(checkDeliveryBottomNavHref("//evil.example")).toEqual({ ok: false, error: "href_not_internal" });
    expect(checkDeliveryBottomNavHref("/stores/no-such-page")).toEqual({ ok: false, error: "href_unknown_route" });
    expect(checkDeliveryBottomNavHref("/stores-typo")).toEqual({ ok: false, error: "href_unknown_route" });
  });

  it("ignores trailing slash, query and hash when matching", () => {
    expect(checkDeliveryBottomNavHref("/stores/")).toMatchObject({ ok: true, path: "/stores" });
    expect(checkDeliveryBottomNavHref("/mypage?tab=1#x")).toMatchObject({ ok: true, path: "/mypage" });
  });
});
