import { describe, expect, it } from "vitest";
import { adminMenu } from "@/components/admin/admin-menu";
import { ARO_IA_001_COMMUNITY_SECTION_KEYS } from "@/lib/admin/aro-ia-001-community-common-links";
import {
  findAdminMenuByKey,
  requireAdminMenuByKey,
  topLevelChildrenByKey,
} from "@/lib/admin/find-admin-menu-item";

describe("find-admin-menu-item", () => {
  it("finds ads workspace leaves by key", () => {
    const ads = findAdminMenuByKey(adminMenu, "ads");
    expect(ads?.children?.length).toBeGreaterThan(0);
    // 광고 어드민 통합 (2026-12-01 · 설계 v3 §4): 광고·배너 10개 메뉴 — 키로 찾기
    expect(findAdminMenuByKey(ads?.children ?? [], "ads-advertising-workspace")?.path).toBe("/admin/advertising");
    expect(findAdminMenuByKey(ads?.children ?? [], "ads-console-all")?.path).toBe("/admin/advertising/ads");
    expect(findAdminMenuByKey(ads?.children ?? [], "ads-console-approvals")?.path).toBe("/admin/advertising/approvals");
    expect(findAdminMenuByKey(adminMenu, "ads-authority-operations")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "delivery-ads-ops")).toBeUndefined();
    expect(ads?.children?.some((c) => c.key === "ads-delivery-ops")).toBe(false);
    expect(findAdminMenuByKey(adminMenu, "ads-applications")).toBeUndefined();
  });

  it("trade no longer owns ads-applications primary; keeps reports", () => {
    // 거래 Admin 설계 v2 §B-2: trade 메뉴는 10 그룹 — 그룹 아래 leaf 를 중첩 검색한다.
    const tradeChildren = findAdminMenuByKey(adminMenu, "trade")?.children ?? [];
    expect(findAdminMenuByKey(tradeChildren, "ads-applications")).toBeUndefined();
    expect(findAdminMenuByKey(tradeChildren, "reports-posts")).toBeTruthy();
    // 광고 어드민 통합 (2026-12-01): 마켓 광고 = 전체 광고 거른 링크 하나
    expect(findAdminMenuByKey(tradeChildren, "trade-promotions")).toBeUndefined();
    // 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 마켓 광고 별칭 삭제 — 광고·배너 › 전체 광고 한 곳
    // 어드민 감사 6단계 (§9 결정 1 · 2026-12-03): 마켓 › 광고·홍보 범위판 (광고 설계 v4 「별칭 삭제」 고정을 바꿈 — 별칭이 아니라 범위판)
    expect(findAdminMenuByKey(tradeChildren, "trade-ads-ledger")?.path).toBe("/admin/trade/ads");
  });

  it("system has no internal tools section (감사 v3 2026-12-02: 코드 삭제)", () => {
    const system = findAdminMenuByKey(adminMenu, "system");
    expect(system?.children?.some((c) => c.key === "platform-system")).toBe(false);
    expect(findAdminMenuByKey(adminMenu, "platform-system")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "platform-ops")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "manage")).toBeUndefined();
  });

  it("returns undefined for removed operations workspace key", () => {
    expect(findAdminMenuByKey(adminMenu, "operations")).toBeUndefined();
  });

  it("requireAdminMenuByKey throws for missing key", () => {
    expect(() => requireAdminMenuByKey(adminMenu, "operations")).toThrow(
      /Missing admin menu key: operations/
    );
  });

  it("topLevelChildrenByKey returns community section headers (ARO-IA-001 + W3 frequency)", () => {
    const children = topLevelChildrenByKey(adminMenu, "community");
    // ops → moderation → content → promo → settings (moderation before content)
    expect(children.map((c) => c.key)).toEqual([...ARO_IA_001_COMMUNITY_SECTION_KEYS]);
    // Leaves stay nested under sections — not direct top-level children.
    expect(children.some((c) => c.key === "community-posts")).toBe(false);
    expect(findAdminMenuByKey(adminMenu, "community-posts")?.path).toBe("/admin/community/posts");
  });
});

describe("admin-menu-config module load", () => {
  it("loads adapter sections from SSOT without inventing a second tree", async () => {
    const mod = await import("@/lib/admin-menu-config");
    // Legacy section adapter stays 7 ids; nav workspaces live in adminMenu
    // (CUT J J-AMD-1 = 12 → 어드민 감사 4단계 = 11: 프로모션 탭 삭제, members after dashboard).
    expect(mod.ADMIN_MENU_SECTIONS).toHaveLength(7);
    expect(adminMenu).toHaveLength(11);
    expect(adminMenu.some((s) => s.key === "promotion")).toBe(false);
    expect(adminMenu.some((s) => s.key === "members")).toBe(true);
    expect(adminMenu.map((s) => s.key).slice(0, 2)).toEqual(["dashboard", "members"]);
    expect(mod.OPS_QUICK_LINKS_PRIORITY.length).toBeGreaterThan(0);
    expect(mod.OPS_QUICK_LINKS_PRIORITY.some((l) => l.href === "/admin/operations")).toBe(
      false
    );
    expect(mod.OPS_MENU_GROUPS.length).toBeGreaterThan(0);
    expect(mod.OPS_MENU_GROUPS.map((g) => g.groupLabel)).toEqual([
      "trade",
      "community",
      "delivery",
      "messenger",
    ]);
    const point = mod.ADMIN_MENU_SECTIONS.find((s) => s.id === "point");
    expect((point?.items ?? []).length).toBeGreaterThan(0);
    // 광고 설계 v4 7-18 (2026-12-01): 회원 포인트 충전 처리 = 광고·배너 › 충전 승인 한 곳 (포인트 묶음에는 원장·정책만)
    expect(point?.items?.some((i) => i.href === "/admin/point-charges")).toBe(false);
    expect(mod.ADMIN_MENU_SECTIONS.find((s) => s.id === "ads")?.items?.some((i) => i.href === "/admin/advertising/charges")).toBe(true);
  });
});
