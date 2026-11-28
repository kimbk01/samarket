import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));

import { decideInAppLink } from "@/components/admin/shell/InAppLinkHost";
import {
  adminExportOpenPageHref,
  isAdminApiDownloadPath,
  parseAdminExportTarget,
} from "@/lib/admin/exports/admin-export-open";

const origin = "https://samarket.vercel.app";

describe("앱 안 링크 판정 (W1·W2)", () => {
  it("관리자 CSV(내려받기 링크) → 앱 안 브라우저로 내려받기 페이지", () => {
    const d = decideInAppLink({
      href: "/api/admin/store-orders/export?view=ops&screen=all",
      origin,
      targetBlank: false,
      download: true,
    });
    expect(d).toEqual({
      kind: "export",
      url: `${origin}/admin/exports/open?to=${encodeURIComponent("/api/admin/store-orders/export?view=ops&screen=all")}`,
    });
  });

  it("관리자 API 링크는 새 창·내려받기 표시가 없어도 내려받기 페이지로 (Apple 결제 대사 CSV)", () => {
    expect(
      decideInAppLink({ href: "/api/admin/apple-iap/reconciliation?format=csv", origin, targetBlank: false, download: false }).kind
    ).toBe("export");
  });

  it("같은 사이트 화면의 새 창 링크 → 같은 화면 안 이동", () => {
    expect(decideInAppLink({ href: "/philife/abc?x=1", origin, targetBlank: true, download: false })).toEqual({
      kind: "navigate",
      path: "/philife/abc?x=1",
    });
  });

  it("다른 사이트 새 창 링크 → 앱 안 브라우저", () => {
    expect(decideInAppLink({ href: "https://semaphore.co/dashboard", origin, targetBlank: true, download: false })).toEqual({
      kind: "external",
      url: "https://semaphore.co/dashboard",
    });
  });

  it("같은 사이트라도 화면이 아닌 주소·http 외부 링크는 건드리지 않는다", () => {
    expect(decideInAppLink({ href: "/api/me/export", origin, targetBlank: true, download: false })).toEqual({ kind: "none" });
    expect(decideInAppLink({ href: "/docs/guide.pdf", origin, targetBlank: true, download: false })).toEqual({ kind: "none" });
    expect(decideInAppLink({ href: "http://example.com/x", origin, targetBlank: true, download: false })).toEqual({ kind: "none" });
  });

  it("보통 링크(새 창·내려받기 아님)는 건드리지 않는다", () => {
    expect(decideInAppLink({ href: "/admin/users", origin, targetBlank: false, download: false })).toEqual({ kind: "none" });
    expect(decideInAppLink({ href: "mailto:a@b.c", origin, targetBlank: true, download: false })).toEqual({ kind: "none" });
  });
});

describe("내려받기 페이지 대상 검사 — 같은 사이트 /api/admin/ 만", () => {
  it("허용", () => {
    expect(parseAdminExportTarget("/api/admin/moim/moims?format=csv")).toBe("/api/admin/moim/moims?format=csv");
    expect(isAdminApiDownloadPath("/api/admin/community/stats")).toBe(true);
  });

  it("거부: 다른 사이트 · 관리자 밖 · 상위 경로 · 빈 값", () => {
    for (const bad of [
      "https://evil.example/api/admin/x",
      "//evil.example/api/admin/x",
      "/api/me",
      "/admin/users",
      "/api/admin/../me",
      "/api/admin/%2e%2e/me",
      "",
      null,
    ]) {
      expect(parseAdminExportTarget(bad as string | null)).toBeNull();
    }
  });

  it("주소 만들기·되읽기 왕복", () => {
    const href = adminExportOpenPageHref("/api/admin/apple-iap/reconciliation?from=2026-11-01&to=2026-11-28&format=csv");
    const to = new URL(href, origin).searchParams.get("to");
    expect(parseAdminExportTarget(to)).toBe("/api/admin/apple-iap/reconciliation?from=2026-11-01&to=2026-11-28&format=csv");
  });
});
