import { describe, expect, it } from "vitest";
import { adminMenu } from "@/components/admin/admin-menu";
import {
  findAdminMenuByKey,
  requireAdminMenuByKey,
  topLevelChildrenByKey,
} from "@/lib/admin/find-admin-menu-item";

describe("customer-platform menu IA (CUT J)", () => {
  it("keeps Customer Platform overview under system workspace (J-AMD-5: flat leaves)", () => {
    expect(adminMenu.some((w) => w.key === "customer-platform")).toBe(false);
    // J-AMD-5: the 시스템 허브 section is dissolved — overview / monitoring are flat system leaves,
    // 공통 콘텐츠 (cp-content) moved to 플랫폼 운영, duplicate Action Queue leaf removed.
    expect(findAdminMenuByKey(adminMenu, "customer-platform")).toBeUndefined();
    const system = requireAdminMenuByKey(adminMenu, "system");
    const systemKids = (system.children ?? []).map((c) => c.key);
    expect(systemKids).toContain("cp-dashboard");
    // 감사 v2 (Owner 2026-12-01): 「모니터링」(같은 화면 #monitoring) 메뉴 삭제 — 「전체 처리 대기함」 한 곳
    expect(systemKids).not.toContain("cp-monitoring");
    // 어드민 감사 4단계 (§1-3 · 2026-12-03): 플랫폼 운영 탭 삭제 — 공통 콘텐츠(cp-content: 공지·약관·사업자 정보)는 시스템 › 앱 콘텐츠
    expect(systemKids).toContain("cp-content");
    expect(findAdminMenuByKey(adminMenu, "cp-action-queue")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "promotion")).toBeUndefined();
    // Extracted to common workspaces
    for (const k of ["cp-support", "cp-member-assets", "cp-store-assets"]) {
      expect(findAdminMenuByKey(adminMenu, k)).toBeUndefined();
    }
    expect(systemKids).not.toContain("cp-notification-engine");
  });

  it("A2-2 + J + B7: Support Center top-level; store_inquiries route KEEP but not primary", () => {
    expect(adminMenu.some((w) => w.key === "support")).toBe(true);
    expect(findAdminMenuByKey(adminMenu, "cp-support-center")?.path).toBe("/admin/support");
    expect(findAdminMenuByKey(adminMenu, "cp-support-archive")?.path).toBe(
      "/admin/support/archive"
    );
    // B7: legacy leaf removed from primary nav (route file may remain).
    expect(findAdminMenuByKey(adminMenu, "cp-store-inquiry")).toBeUndefined();
    const supportPaths = (findAdminMenuByKey(adminMenu, "support")?.children ?? [])
      .flatMap(function walk(n): string[] {
        const own = n.path ? [n.path] : [];
        return [...own, ...(n.children ?? []).flatMap(walk)];
      });
    expect(supportPaths).not.toContain("/admin/store-inquiries");
    expect(supportPaths).not.toContain("/admin/member-notes?kind=inquiry");
    expect(supportPaths).not.toContain("/admin/platform-inquiries");
  });

  it("keeps notice under CP content; notification engine under notifications workspace", () => {
    const communityKids = topLevelChildrenByKey(adminMenu, "community");
    expect(communityKids.some((c) => c.key === "community-notices")).toBe(false);
    expect(findAdminMenuByKey(adminMenu, "cp-notice")?.path).toBe("/admin/app/notices");
    expect(findAdminMenuByKey(adminMenu, "cp-notification-engine")?.path).toBe(
      "/admin/notifications"
    );
    expect(adminMenu.some((w) => w.key === "notifications")).toBe(true);
  });

  it("member points live under finance workspace (not dissolved common)", () => {
    expect(findAdminMenuByKey(adminMenu, "common")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "finance-member-point")).toBeTruthy();
    // 광고 설계 v4 7-18 (2026-12-01): 포인트 충전 처리 = 광고·배너 › 충전 승인 한 곳 (재무 메뉴 중복 제거)
    expect(findAdminMenuByKey(adminMenu, "points-charge")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "ads-authority-charge-inquiry")?.path).toBe("/admin/advertising/charges");
    expect(adminMenu.some((w) => w.key === "finance")).toBe(true);
  });

  it("does not keep CS ops under delivery top-level children", () => {
    const deliveryKids = topLevelChildrenByKey(adminMenu, "delivery");
    expect(deliveryKids.some((c) => (c.path ?? "").includes("member-notes"))).toBe(false);
    expect(deliveryKids.some((c) => (c.path ?? "").includes("platform-inquiries"))).toBe(false);
  });
});
