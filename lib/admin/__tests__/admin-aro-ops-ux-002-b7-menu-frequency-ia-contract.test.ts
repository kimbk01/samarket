/**
 * ARO-OPS-UX-002-B7 — Menu / Frequency Final IA contract (static).
 * Ownership · order · duplicates · roots only. No page rewrite.
 */
import { describe, expect, it } from "vitest";
import { adminMenu, collectAdminMenuPathEntries } from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import {
  listAdminWorkspaces,
  resolveActiveWorkspace,
  resolveAdminBreadcrumb,
  resolveWorkspaceRootPath,
} from "@/lib/admin/admin-workspace-routing";
import { CUT_J_WORKSPACE_ORDER } from "@/lib/admin/admin-real-operation-cut-j-ia-separation-hard-lock";

describe("ARO-OPS-UX-002-B7 menu / frequency final IA", () => {
  it("B7-01/02 keeps CUT J top-level workspaces in operational order (어드민 감사 4단계: 공통 7 → 서비스 4, 프로모션 없음)", () => {
    expect(adminMenu.map((w) => w.key)).toEqual([...CUT_J_WORKSPACE_ORDER]);
    expect(CUT_J_WORKSPACE_ORDER).not.toContain("promotion");
    expect(findAdminMenuByKey(adminMenu, "growth")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "common")).toBeUndefined();
  });

  it("B7-03/14/16/18 roots are Dashboard / Control Planes", () => {
    expect(resolveWorkspaceRootPath(findAdminMenuByKey(adminMenu, "dashboard")!)).toBe("/admin");
    expect(resolveWorkspaceRootPath(findAdminMenuByKey(adminMenu, "delivery")!)).toBe(
      "/admin/delivery"
    );
    expect(resolveWorkspaceRootPath(findAdminMenuByKey(adminMenu, "trade")!)).toBe("/admin/trade");
    expect(resolveWorkspaceRootPath(findAdminMenuByKey(adminMenu, "community")!)).toBe(
      "/admin/community"
    );
    expect(resolveWorkspaceRootPath(findAdminMenuByKey(adminMenu, "messenger")!)).toBe(
      "/admin/messenger"
    );
    expect(resolveWorkspaceRootPath(findAdminMenuByKey(adminMenu, "finance")!)).toBe(
      "/admin/finance"
    );
    expect(resolveWorkspaceRootPath(findAdminMenuByKey(adminMenu, "ads")!)).toBe(
      "/admin/advertising"
    );
    expect(resolveWorkspaceRootPath(findAdminMenuByKey(adminMenu, "support")!)).toBe(
      "/admin/support"
    );
    expect(resolveWorkspaceRootPath(findAdminMenuByKey(adminMenu, "notifications")!)).toBe(
      "/admin/notifications"
    );
  });

  it("B7-05 delivery daily ops precede config/archive sections (J-AMD-3)", () => {
    const top = (findAdminMenuByKey(adminMenu, "delivery")?.children ?? []).map((c) => c.key);
    // J-AMD-3: daily operator sections (stores · orders · field) precede config sections.
    expect(top[0]).toBe("delivery-dashboard");
    for (const daily of ["delivery-section-stores", "delivery-orders", "delivery-section-field"]) {
      expect(top.indexOf(daily)).toBeGreaterThan(0);
      expect(top.indexOf(daily)).toBeLessThan(top.indexOf("delivery-section-home-layout"));
      expect(top.indexOf(daily)).toBeLessThan(top.indexOf("delivery-section-settings"));
    }
    expect(top.indexOf("delivery-section-settings")).toBe(top.length - 1);
    const stores = (findAdminMenuByKey(adminMenu, "delivery-section-stores")?.children ?? []).map(
      (c) => c.key
    );
    expect(stores[0]).toBe("stores-commerce");
  });

  it("B7-06/08/09 no path duplicates; legacy/stub not primary peers of control planes", () => {
    const entries = collectAdminMenuPathEntries(adminMenu);
    const counts = new Map<string, string[]>();
    for (const e of entries) {
      const list = counts.get(e.path) ?? [];
      list.push(e.key);
      counts.set(e.path, list);
    }
    expect([...counts.entries()].filter(([, keys]) => keys.length > 1)).toEqual([]);

    expect(findAdminMenuByKey(adminMenu, "support-legacy")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "cp-store-inquiry")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "ads-delivery-ops")).toBeUndefined();

    const adsKids = (findAdminMenuByKey(adminMenu, "ads")?.children ?? []).map((c) => c.key);
    // 광고 어드민 통합 (Owner 「권장안대로 승인」 2026-12-01 · 설계 v3 §4): 광고 = 10개 메뉴 (광고 현황 첫 자리 · 숨김 legacy 없음)
    // 어드민 감사 4단계 (§1-3): + 이벤트 · 앱 진입 묶음 (← 프로모션)
    expect(adsKids[0]).toBe("ads-advertising-workspace");
    expect(adsKids).toHaveLength(12);
    expect(adsKids.slice(10)).toEqual(["ads-section-events", "ads-section-startup"]);
    expect(adsKids).not.toContain("ads-legacy");
    expect(findAdminMenuByKey(adminMenu, "ads-paid")).toBeUndefined();
  });

  it("B7-10..13 domain ownership preserved", () => {
    expect(resolveActiveWorkspace("/admin/stores/orders", "master").id).toBe("delivery");
    expect(resolveActiveWorkspace("/admin/posts-management", "master").id).toBe("trade");
    expect(resolveActiveWorkspace("/admin/community/reports", "master").id).toBe("community");
    expect(resolveActiveWorkspace("/admin/chats/general", "master").id).toBe("messenger");
    expect(resolveActiveWorkspace("/admin/chats/group", "master").id).toBe("messenger");
    // 마켓 재감사 v2 M-1 (2026-12-02): 거래 채팅 옛 메신저 주소는 마켓 「거래 채팅방」이 강조한다
    expect(resolveActiveWorkspace("/admin/chats/trade?from=messenger", "master").id).toBe("trade");
    expect(resolveActiveWorkspace("/admin/chats?type=trade", "master").id).toBe("trade");
    // 어드민 감사 4단계 G9: 주문 채팅은 배달·매장 › 주문 › 주문 채팅 한 곳 (옛 telRING 주소도 배달·매장이 강조)
    expect(resolveActiveWorkspace("/admin/order-chats?from=messenger", "master").id).toBe("delivery");
    expect(resolveActiveWorkspace("/admin/chats?type=store_order", "master").id).toBe("delivery");
  });

  it("B7-15 B3 statement remains contextual finance ownership, not sidebar leaf", () => {
    const paths = collectAdminMenuPathEntries(adminMenu).map((e) => e.path);
    expect(paths.some((p) => p.includes("view=statement"))).toBe(false);
    expect(resolveActiveWorkspace("/admin/finance?storeId=x&view=statement", "master").id).toBe(
      "finance"
    );
  });

  it("B7-17/20 ads + notifications semantics; popup under ads", () => {
    // 광고 어드민 통합 (2026-12-01): 피드 신청 = 승인 대기 · 위치 지도 = 자리·순서 · 팝업 = 광고 종류(전체 광고 · 상세는 광고·배너)
    expect(findAdminMenuByKey(adminMenu, "ads-console-approvals")?.path).toBe("/admin/advertising/approvals");
    expect(findAdminMenuByKey(adminMenu, "ads-authority-placements")?.matchPaths).toContain("/admin/delivery-ads/inventory");
    expect(findAdminMenuByKey(adminMenu, "promotion-popup")).toBeUndefined();
    expect(resolveActiveWorkspace("/admin/platform-popup/abc", "master").id).toBe("ads");
    // 알림 감사 2026-12-02 1단계: 알림음 = /admin/notifications/sounds (옛 주소는 시스템 「설정관리」 접두에 걸렸음 — 감사 2-1)
    expect(resolveActiveWorkspace("/admin/notifications/sounds", "master").id).toBe(
      "notifications"
    );
    expect(findAdminMenuByKey(adminMenu, "settings-notifications")?.path).toBe(
      "/admin/notifications/sounds"
    );
  });

  it("B7-19 Support ≠ Messenger; B7-21 Reset under system", () => {
    expect(resolveActiveWorkspace("/admin/support", "master").id).toBe("support");
    expect(resolveActiveWorkspace("/admin/chats/messenger", "master").id).toBe("messenger");
    expect(findAdminMenuByKey(adminMenu, "system-prelaunch-reset")?.path).toBe(
      "/admin/system/data-reset"
    );
    expect(resolveActiveWorkspace("/admin/system/data-reset", "master").id).toBe("system");
    expect(resolveActiveWorkspace("/admin/prelaunch-reset", "master").id).toBe("system");
  });

  it("B7-24/25 breadcrumb ownership tracks workspace", () => {
    const finance = listAdminWorkspaces("master").find((w) => w.id === "finance")!;
    const crumbs = resolveAdminBreadcrumb("/admin/finance", finance);
    expect(crumbs[0]?.key).toBe("finance");
    expect(crumbs.some((c) => c.key === "store-finance-admin")).toBe(true);

    const ads = listAdminWorkspaces("master").find((w) => w.id === "ads")!;
    const adsCrumbs = resolveAdminBreadcrumb("/admin/advertising/ads", ads);
    expect(adsCrumbs[0]?.key).toBe("ads");
    expect(adsCrumbs.some((c) => c.key === "ads-console-all")).toBe(true);
  });

  it("B7-26 deeplink query/hash preserved on canonical leaves", () => {
    // 광고 어드민 통합 (2026-12-01): 도메인 메뉴 광고 링크 = 전체 광고 + 도메인 거름 쿼리
    // 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 도메인 광고 별칭 삭제 — 전체 광고 한 곳
    // 어드민 감사 6단계 (§9 결정 1 · 2026-12-03): 마켓 광고 범위판 — 공통 주소 별칭이 아니라 /admin/trade/ads (광고 설계 v4 고정을 바꿈)
    expect(findAdminMenuByKey(adminMenu, "trade-ads-ledger")?.path).toBe("/admin/trade/ads");
    // 거래 Admin 설계 v2 D-37: 알바 관리 별도 메뉴 제거 — 같은 목록의 유형 탭(`?tab=jobs` 는 리다이렉트로 유지).
    expect(findAdminMenuByKey(adminMenu, "jobs-management")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "posts-management")?.path).toBe("/admin/posts-management");
  });
});
