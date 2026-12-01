import { describe, expect, it } from "vitest";
import { adminMenu, type AdminMenuItem } from "@/components/admin/admin-menu";
import {
  bestMatchingMenuPath,
  collectMenuPathEntries,
  collectMenuPaths,
  isLeafMenuActive,
  menuPathMatchScore,
} from "@/components/admin/sidebar/admin-sidebar-active-path";
import {
  listAdminWorkspaces,
  resolveActiveWorkspace,
} from "@/lib/admin/admin-workspace-routing";

function workspaceEntries(key: string) {
  const ws = adminMenu.find((w) => w.key === key);
  if (!ws) return [];
  return collectMenuPathEntries(ws.children?.length ? ws.children : [ws]);
}

function workspacePaths(key: string): string[] {
  return workspaceEntries(key).map((e) => e.path);
}

/** Mirror AdminSidebarItem leaf active using real menu item metadata. */
function activeLeaves(workspaceKey: string, current: string): string[] {
  const ws = adminMenu.find((w) => w.key === workspaceKey);
  if (!ws?.children?.length) return [];
  const scope = collectMenuPathEntries(ws.children);
  const out: string[] = [];
  function walk(items: AdminMenuItem[]) {
    for (const item of items) {
      if (item.children?.length) {
        walk(item.children);
        continue;
      }
      if (!item.path) continue;
      if (
        isLeafMenuActive(item.path, current, scope, item.matchPaths, {
          exactPath: item.exactPath === true,
          matchPathPrefixes: item.matchPathPrefixes,
        })
      ) {
        out.push(item.path);
      }
    }
  }
  walk(ws.children);
  return out;
}

describe("admin sidebar active path authority", () => {
  const cases: Array<{
    name: string;
    workspaceKey: string;
    path: string;
    expectLeaf: string | null;
    expectCount: number;
  }> = [
    // 광고 어드민 통합 (2026-12-01 · 설계 v3 §4): 광고 현황은 정확히 /admin/advertising 만 · 상세는 전체 광고
    {
      name: "ads overview exact (not all-ads list)",
      workspaceKey: "ads",
      path: "/admin/advertising",
      expectLeaf: "/admin/advertising",
      expectCount: 1,
    },
    {
      name: "ad detail under all ads",
      workspaceKey: "ads",
      path: "/admin/advertising/ads/feed_admin/abc",
      expectLeaf: "/admin/advertising/ads",
      expectCount: 1,
    },
    {
      // 설계 v2 §1-3: 통화 기록은 /admin/chats/calls, 방 상세(/admin/chats/messenger/{id})는 「전체」 아래.
      name: "calls page",
      workspaceKey: "messenger",
      path: "/admin/chats/calls",
      expectLeaf: "/admin/chats/calls",
      expectCount: 1,
    },
    {
      name: "trailing slash",
      workspaceKey: "messenger",
      path: "/admin/chats/calls/",
      expectLeaf: "/admin/chats/calls",
      expectCount: 1,
    },
    {
      name: "room detail under all chats",
      workspaceKey: "messenger",
      path: "/admin/chats/messenger/room-1",
      expectLeaf: "/admin/chats",
      expectCount: 1,
    },
    {
      name: "hash ignored",
      workspaceKey: "messenger",
      path: "/admin/chats/calls#section",
      expectLeaf: "/admin/chats/calls",
      expectCount: 1,
    },
    {
      name: "support center leaf",
      workspaceKey: "support",
      path: "/admin/support",
      expectLeaf: "/admin/support",
      expectCount: 1,
    },
    {
      name: "support archive sibling",
      workspaceKey: "support",
      path: "/admin/support/archive",
      expectLeaf: "/admin/support/archive",
      expectCount: 1,
    },
    {
      // J-AMD-1: /admin/reports lives under members (not system).
      name: "members reports root",
      workspaceKey: "members",
      path: "/admin/reports",
      expectLeaf: "/admin/reports",
      expectCount: 1,
    },
    {
      name: "trade reports product-open query",
      workspaceKey: "trade",
      path: "/admin/reports?domain=trade&target_type=product",
      // 거래 Admin 설계 v2 §B-2: 예전 URL 은 canonical /admin/trade/reports leaf 를 강조한다.
      expectLeaf: "/admin/trade/reports",
      expectCount: 1,
    },
    {
      name: "trade reports domain-only query",
      workspaceKey: "trade",
      path: "/admin/reports?domain=trade",
      expectLeaf: "/admin/trade/reports",
      expectCount: 1,
    },
  ];

  it.each(cases)("$name → leaf=$expectLeaf count=$expectCount", (c) => {
    const scope = workspaceEntries(c.workspaceKey);
    const actives = activeLeaves(c.workspaceKey, c.path);
    expect(actives.length).toBe(c.expectCount);
    if (c.expectLeaf) {
      // bestMatchingMenuPath may return a matchPaths entry; active leaf is the menu item path.
      expect(actives).toEqual([c.expectLeaf]);
      expect(bestMatchingMenuPath(c.path, scope)).not.toBeNull();
    } else {
      expect(actives).toEqual([]);
    }
  });

  it("delivery ad detail (자세히 편집) activates 전체 광고 leaf — 광고 어드민 통합 2026-12-01", () => {
    const scope = workspaceEntries("ads");
    const detail = "/admin/delivery-ads/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    expect(bestMatchingMenuPath(detail, scope)).not.toBeNull();
    expect(activeLeaves("ads", detail)).toEqual(["/admin/advertising/ads"]);
    expect(activeLeaves("ads", "/admin/delivery-ads/inventory")).toEqual(["/admin/advertising/placements"]);
    expect(activeLeaves("ads", "/admin/delivery-ads/cash-charges")).toEqual(["/admin/advertising/charges"]);
  });

  it("never activates parent when longer descendant wins", () => {
    const scope = workspaceEntries("messenger");
    const current = "/admin/chats/calls";
    expect(isLeafMenuActive("/admin/chats", current, scope)).toBe(false);
    expect(isLeafMenuActive("/admin/chats/calls", current, scope)).toBe(true);
  });

  it("distinguishes support center vs archive sibling", () => {
    const scope = workspaceEntries("support");
    expect(isLeafMenuActive("/admin/support", "/admin/support", scope)).toBe(true);
    expect(isLeafMenuActive("/admin/support/archive", "/admin/support", scope)).toBe(false);
    expect(isLeafMenuActive("/admin/support", "/admin/support/archive", scope)).toBe(false);
    expect(isLeafMenuActive("/admin/support/archive", "/admin/support/archive", scope)).toBe(true);
  });

  it("distinguishes CP hash siblings (dashboard vs monitoring)", () => {
    expect(activeLeaves("system", "/admin/customer-platform")).toEqual([
      "/admin/customer-platform",
    ]);
    // J-AMD-5: duplicate 「Action Queue」 leaf removed — the anchor URL highlights 시스템 개요.
    expect(activeLeaves("system", "/admin/customer-platform#action-queue")).toEqual([
      "/admin/customer-platform",
    ]);
    // 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 「모니터링」 메뉴 삭제 — 옛 주소도 전체 처리 대기함 강조
    expect(activeLeaves("system", "/admin/customer-platform#monitoring")).toEqual([
      "/admin/customer-platform",
    ]);
  });

  it("rejects sibling prefix collisions", () => {
    expect(menuPathMatchScore("/admin/reports", "/admin/report")).toBe(-1);
    expect(menuPathMatchScore("/admin/stores", "/admin/store")).toBe(-1);
    expect(menuPathMatchScore("/admin/chats", "/admin/chat")).toBe(-1);
  });

  it("keeps one active workspace for each sample path", () => {
    for (const path of [
      "/admin",
      "/admin/",
      "/admin/common",
      "/admin/users",
      "/admin/reports",
      "/admin/stores",
      "/admin/chats/calls",
      "/admin/support",
      "/admin/support/archive",
      "/admin/unknown-route-xyz",
    ]) {
      const ws = resolveActiveWorkspace(path, "master");
      const matches = listAdminWorkspaces("master").filter((w) => w.id === ws.id);
      expect(matches.length).toBe(1);
    }
  });
});
