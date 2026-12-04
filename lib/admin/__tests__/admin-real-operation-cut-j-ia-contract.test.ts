/**
 * CUT J — Domain / Common Operation IA navigation contract (J1–J34).
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  adminMenu,
  collectAdminMenuPathEntries,
  filterMenuByRole,
  filterMenuForPublicSidebar,
  type AdminMenuItem,
} from "@/components/admin/admin-menu";
import {
  collectMenuPathEntries,
  isLeafMenuActive,
} from "@/components/admin/sidebar/admin-sidebar-active-path";
import { ADMIN_MENU_PRE_J_AMD_5_LEAVES } from "@/lib/admin/__tests__/fixtures/admin-menu-pre-j-amd-5-leaves";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import { resolveActiveWorkspace } from "@/lib/admin/admin-workspace-routing";
import {
  assertAdminRealOperationCutJIaSeparationHardLock,
  CUT_I_CARRY_INTO_J,
  CUT_J_CONFIG_VS_OPERATION,
  CUT_J_J_AMD_3_ADDED_LEAF,
  CUT_J_J_AMD_3_DELIVERY_TREE,
  CUT_J_J_AMD_3_MOVED_OUT_OF_DELIVERY,
  CUT_J_J_AMD_3_REMOVED_SECTIONS,
  CUT_J_J_AMD_4_MESSENGER_TREE,
  CUT_J_J_AMD_4_MOVED_INTO_MESSENGER,
  CUT_J_J_AMD_4_REDIRECTS,
  CUT_J_TELRING_ROOM_TYPE_REDIRECTS,
  CUT_J_J_AMD_4_REMOVED_SECTIONS,
  CUT_J_J_AMD_4_REPOINTED_LEAVES,
  CUT_J_J_AMD_5_HIDDEN_LEAVES,
  CUT_J_PLATFORM_V3_DELETED_LEAVES,
  CUT_J_J_AMD_5_UNHIDDEN_LEAVES,
  CUT_J_SYSTEM_V3_DELETED_ROUTES,
  CUT_J_J_AMD_5_MASTER_ONLY_SYSTEM_LEAVES,
  CUT_J_J_AMD_5_MEMBERS_LEAVES,
  CUT_J_IA_R1_MEMBERS_TREE,
  CUT_J_APP_ENTRY_V3_MOVED_LEAVES,
  CUT_J_APP_ENTRY_V3_SECTION,
  CUT_J_ADS_CONSOLE_REDIRECTED_PATHS,
  CUT_J_NOTIFICATIONS_S1_REDIRECTED_PATHS,
  CUT_J_ADS_CONSOLE_ABSORBED_LEAVES,
  CUT_J_INFO_SHARE_ABSORBED_LEAVES,
  CUT_J_J_AMD_5_ADDED_STAFF_LEAF,
  CUT_J_STAGE4_ABSORBED_LEAVES,
  CUT_J_STAGE4_ADS_SECTIONS,
  CUT_J_STAGE4_MOVED_LEAVES,
  CUT_J_STAGE4_REDIRECTED_PATHS,
  CUT_J_J_AMD_5_REMOVED_LEAVES,
  CUT_J_J_AMD_5_REMOVED_SECTIONS,
  CUT_J_J_AMD_5_SYSTEM_TREE,
  CUT_J_J_AMD_5_WORKSPACE_LABELS,
  CUT_J_LEGACY_PRIMARY_FORBIDDEN,
  CUT_J_NAV_SSOT,
  CUT_J_WORKSPACE_ORDER,
} from "@/lib/admin/admin-real-operation-cut-j-ia-separation-hard-lock";

const ROOT = path.resolve(__dirname, "../../..");

/**
 * 마무리 R1: 화면 없이 next.config 이동 표가 넘기는 옛 주소는 도착 주소로 판정한다(브라우저가 실제로 머무는 곳).
 * 그래서 메뉴 강조 주소(matchPaths)에 옛 주소를 둘 필요가 없다.
 */
function landing(route: string): string {
  const base = route.split(/[?#]/)[0]!;
  if (existsSync(path.join(ROOT, `app${base}/page.tsx`))) return route;
  return legacyRedirectDestination(base) ?? route;
}

function workspaceOf(route: string) {
  return resolveActiveWorkspace(landing(route), "master").id;
}

function liveTree(key: string) {
  return (findAdminMenuByKey(adminMenu, key)?.children ?? []).map((c) => ({
    key: c.key,
    children: (c.children ?? []).map((k) => k.key),
  }));
}

function walkLeaves(items: AdminMenuItem[], out: AdminMenuItem[] = []): AdminMenuItem[] {
  for (const item of items) {
    if (item.children?.length) walkLeaves(item.children, out);
    else out.push(item);
  }
  return out;
}

/** Sidebar-equivalent: some leaf of the resolved workspace is active for `route`. */
function activeLeafKeys(rawRoute: string): string[] {
  const route = landing(rawRoute);
  const ws = resolveActiveWorkspace(route, "master");
  const children = ws.item.children?.length ? ws.item.children : [ws.item];
  const scope = collectMenuPathEntries(children);
  return walkLeaves(children)
    .filter((leaf) =>
      isLeafMenuActive(leaf.path, route, scope, leaf.matchPaths, {
        exactPath: leaf.exactPath === true,
        matchPathPrefixes: leaf.matchPathPrefixes,
      })
    )
    .map((leaf) => leaf.key);
}


/** 어드민 감사 9단계 L6 — next.config 이동 표 (`config/admin-legacy-redirects.json`) 의 도착 주소 */
function legacyRedirectDestination(source: string): string | undefined {
  const rows = JSON.parse(readFileSync(path.join(ROOT, "config/admin-legacy-redirects.json"), "utf8")) as Array<{
    source: string;
    destination: string;
  }>;
  return rows.find((r) => r.source === source)?.destination;
}

describe("CUT J IA separation hard lock", () => {
  it("anchor asserts", () => {
    expect(assertAdminRealOperationCutJIaSeparationHardLock()).toBe(true);
    expect(CUT_J_NAV_SSOT.menuTreeAuthority).toBe("components/admin/admin-menu.ts");
  });

  it("J1 /admin → dashboard (운영 / Action Center)", () => {
    expect(workspaceOf("/admin")).toBe("dashboard");
  });

  it("J2 HOME config → delivery", () => {
    expect(workspaceOf(CUT_J_CONFIG_VS_OPERATION.homeConfigRoute)).toBe("delivery");
  });

  it("J3 Category config → delivery", () => {
    expect(workspaceOf(CUT_J_CONFIG_VS_OPERATION.categoryConfigRoute)).toBe("delivery");
  });

  it("J4 Store/order management → delivery", () => {
    expect(workspaceOf("/admin/stores")).toBe("delivery");
    expect(workspaceOf("/admin/stores/orders")).toBe("delivery");
  });

  it("J5 Trade management → trade", () => {
    expect(workspaceOf("/admin/trade")).toBe("trade");
    expect(workspaceOf("/admin/posts-management")).toBe("trade");
  });

  it("J6 Community management → community", () => {
    expect(workspaceOf("/admin/community/posts")).toBe("community");
  });

  it("J7 Messenger admin surface → messenger", () => {
    expect(workspaceOf("/admin/chats/messenger")).toBe("messenger");
    expect(workspaceOf("/admin/chats/reported")).toBe("messenger");
  });

  it("J8 /admin/finance → finance", () => {
    expect(workspaceOf("/admin/finance")).toBe("finance");
  });

  it("J9 Point / Coin / Cash leaves → finance", () => {
    // 광고 설계 v4 7-18 (2026-12-01): 포인트 충전 처리 = 광고·배너 › 충전 승인 한 곳 (옛 주소는 넘김 · 재무는 거른 링크)
    expect(workspaceOf("/admin/point-charges")).toBe("ads");
    expect(findAdminMenuByKey(adminMenu, "points-charge")).toBeUndefined();
    expect(workspaceOf("/admin/store-point-ledger")).toBe("finance");
    expect(findAdminMenuByKey(adminMenu, "finance-member-point")).toBeTruthy();
    expect(findAdminMenuByKey(adminMenu, "finance-store-currency")).toBeTruthy();
  });

  it("J10 /admin/delivery-ads → ads", () => {
    expect(workspaceOf("/admin/delivery-ads")).toBe("ads");
  });

  it("J11 /admin/feed-ads → ads", () => {
    expect(workspaceOf("/admin/feed-ads")).toBe("ads");
  });

  it("J12 팝업 = 광고 종류 — 목록은 전체 광고로 넘기고 편집 상세는 광고·배너 (광고 어드민 통합 2026-12-01)", () => {
    expect(workspaceOf("/admin/platform-popup/abc")).toBe("ads");
    expect(readFileSync(path.join(ROOT, "app/admin/platform-popup/page.tsx"), "utf8")).toContain(
      'adsConsoleLegacyRedirectHref("/admin/platform-popup"'
    );
  });

  it("J13 Placement Map → ads (자리·순서)", () => {
    expect(workspaceOf("/admin/delivery-ads/inventory")).toBe("ads");
    expect(findAdminMenuByKey(adminMenu, "ads-authority-placements")?.matchPaths).toContain(
      CUT_J_CONFIG_VS_OPERATION.placementMapRoute
    );
  });

  it("J14 /admin/support → support", () => {
    expect(workspaceOf("/admin/support")).toBe("support");
  });

  it("J15 notifications → notifications", () => {
    expect(workspaceOf("/admin/notifications")).toBe("notifications");
  });

  it("J16 /admin/system/data-reset → system (prelaunch redirects)", () => {
    expect(workspaceOf("/admin/system/data-reset")).toBe("system");
    expect(workspaceOf("/admin/prelaunch-reset")).toBe("system");
  });

  it("J17 legacy platform inquiry not primary", () => {
    const paths = collectAdminMenuPathEntries(adminMenu).map((e) => e.path);
    expect(paths).not.toContain(CUT_J_LEGACY_PRIMARY_FORBIDDEN.platformInquiriesPrimary);
  });

  it("J18 AST-002 store points charges not primary nav", () => {
    expect(
      findAdminMenuByKey(adminMenu, CUT_J_LEGACY_PRIMARY_FORBIDDEN.ast002StorePointChargesMenuKey)
    ).toBeUndefined();
  });

  it("J19 no duplicate canonical mutation page (one path = one leaf)", () => {
    const entries = collectAdminMenuPathEntries(adminMenu);
    const counts = new Map<string, string[]>();
    for (const e of entries) {
      const list = counts.get(e.path) ?? [];
      list.push(e.key);
      counts.set(e.path, list);
    }
    const dupes = [...counts.entries()].filter(([, keys]) => keys.length > 1);
    expect(dupes).toEqual([]);
  });

  it("J20 config vs operation boundary preserved", () => {
    expect(workspaceOf(CUT_J_CONFIG_VS_OPERATION.homeConfigRoute)).toBe(
      CUT_J_CONFIG_VS_OPERATION.homeConfigWorkspace
    );
    expect(workspaceOf(CUT_J_CONFIG_VS_OPERATION.deliveryAdsOpsRoute)).toBe(
      CUT_J_CONFIG_VS_OPERATION.deliveryAdsOpsWorkspace
    );
    expect(CUT_J_CONFIG_VS_OPERATION.placementMapIsConfigWriter).toBe(false);
    const deliveryPaths = collectAdminMenuPathEntries(
      findAdminMenuByKey(adminMenu, "delivery")?.children ?? []
    );
    const opsKeys = deliveryPaths.map((e) => e.key);
    expect(opsKeys.length).toBeGreaterThan(0);
    expect(opsKeys).not.toContain("delivery-ads-control");
    expect(opsKeys).not.toContain("store-ads-section");
  });

  it("J-AMD-3 delivery operator-task sections match live menu", () => {
    const delivery = findAdminMenuByKey(adminMenu, "delivery");
    const live = (delivery?.children ?? []).map((c) => ({
      key: c.key,
      children: (c.children ?? []).map((k) => k.key),
    }));
    expect(live).toEqual(
      CUT_J_J_AMD_3_DELIVERY_TREE.map((n) => ({ key: n.key, children: [...n.children] }))
    );
    for (const section of delivery?.children ?? []) {
      if (section.children?.length) expect(section.path).toBeUndefined();
    }
    for (const k of CUT_J_J_AMD_3_REMOVED_SECTIONS) {
      expect(findAdminMenuByKey(adminMenu, k)).toBeUndefined();
    }
    const added = findAdminMenuByKey(adminMenu, CUT_J_J_AMD_3_ADDED_LEAF.key);
    expect(added?.path).toBe(CUT_J_J_AMD_3_ADDED_LEAF.path);
    expect(workspaceOf(CUT_J_J_AMD_3_ADDED_LEAF.path)).toBe("delivery");
    for (const moved of CUT_J_J_AMD_3_MOVED_OUT_OF_DELIVERY) {
      expect(findAdminMenuByKey(adminMenu, moved.key)?.path).toBe(moved.path);
      const parent = findAdminMenuByKey(adminMenu, moved.parent);
      expect((parent?.children ?? []).map((c) => c.key)).toContain(moved.key);
      expect(workspaceOf(moved.path)).toBe(moved.workspace);
    }
  });

  it("J-AMD-4 chat workspace sections match live menu", () => {
    const messenger = findAdminMenuByKey(adminMenu, "messenger");
    const live = (messenger?.children ?? []).map((c) => ({
      key: c.key,
      children: (c.children ?? []).map((k) => k.key),
    }));
    expect(live).toEqual(
      CUT_J_J_AMD_4_MESSENGER_TREE.map((n) => ({ key: n.key, children: [...n.children] }))
    );
    for (const section of messenger?.children ?? []) {
      if (section.children?.length) expect(section.path).toBeUndefined();
    }
    for (const k of CUT_J_J_AMD_4_REMOVED_SECTIONS) {
      expect(findAdminMenuByKey(adminMenu, k)).toBeUndefined();
    }
    for (const leaf of CUT_J_J_AMD_4_REPOINTED_LEAVES) {
      const node = findAdminMenuByKey(adminMenu, leaf.key);
      expect(node?.path).toBe(leaf.path);
      expect(node?.matchPaths ?? []).toContain(leaf.legacyMatchPath);
      // 어드민 감사 4단계 G9: 배달 주문 채팅방 = 배달·매장 › 주문 › 주문 채팅 한 곳
      expect(workspaceOf(leaf.legacyMatchPath)).toBe(leaf.workspace);
      expect(workspaceOf(leaf.path)).toBe(leaf.workspace);
    }
    for (const moved of CUT_J_J_AMD_4_MOVED_INTO_MESSENGER) {
      expect(findAdminMenuByKey(adminMenu, moved.key)?.path).toBe(moved.path);
      const parent = findAdminMenuByKey(adminMenu, moved.parent);
      expect((parent?.children ?? []).map((c) => c.key)).toContain(moved.key);
      expect(workspaceOf(moved.path)).toBe(moved.workspace);
    }
    const leafPaths = collectAdminMenuPathEntries(adminMenu).map((e) => e.path);
    expect(leafPaths.some((p) => p.includes("from=messenger"))).toBe(false);
    for (const r of CUT_J_J_AMD_4_REDIRECTS) {
      expect(leafPaths).not.toContain(r.from);
      // 어드민 감사 9단계 L6: 문자열 그대로 넘기던 이동 화면 → next.config 이동 표
      expect(legacyRedirectDestination(r.from)).toBe(r.to);
    }
    // telRING SSOT (Owner 2026-12-02): 유형별 옛 목록 주소는 딥링크를 유지한 채 채팅방 목록 한 주소로 이동
    for (const r of CUT_J_TELRING_ROOM_TYPE_REDIRECTS) {
      expect(leafPaths).not.toContain(r.from);
      const page = readFileSync(path.join(ROOT, "app", ...r.from.slice(1).split("/"), "page.tsx"), "utf8");
      expect(page).toContain(`chatRoomTypeListHref("${r.type}"`);
    }
  });

  it("J-AMD-5 members · system trees match live menu (어드민 감사 4단계: 프로모션 탭 없음 · 옮긴 메뉴 위치)", () => {
    expect(adminMenu.map((w) => w.key)).toEqual([...CUT_J_WORKSPACE_ORDER]);
    for (const ws of CUT_J_J_AMD_5_WORKSPACE_LABELS) {
      expect(findAdminMenuByKey(adminMenu, ws.key)?.titleKey).toBe(ws.titleKey);
    }
    // Admin IA R1 (2026-10-30): members 는 섹션 3개 — leaf 순서·경로는 그대로 비교한다.
    expect(
      walkLeaves(findAdminMenuByKey(adminMenu, "members")?.children ?? [])
        .filter((c) => !c.entryAlias) // 재감사: 리뷰 별칭 진입점은 원래 메뉴(배달·거래) leaf
        .map((c) => ({
        key: c.key,
        path: c.path,
      }))
    ).toEqual(CUT_J_J_AMD_5_MEMBERS_LEAVES.map((l) => ({ key: l.key, path: l.path })));
    expect(liveTree("members")).toEqual(
      CUT_J_IA_R1_MEMBERS_TREE.map((n) => ({ key: n.key, children: [...n.children] }))
    );
    expect(findAdminMenuByKey(adminMenu, "staff")).toBeUndefined();
    // F3: 관리자 계정·권한 — members 마지막 leaf, master-only, 경로 1개.
    const staffLeaf = findAdminMenuByKey(adminMenu, CUT_J_J_AMD_5_ADDED_STAFF_LEAF.key);
    expect(staffLeaf?.path).toBe(CUT_J_J_AMD_5_ADDED_STAFF_LEAF.path);
    expect(staffLeaf?.roles).toEqual([...CUT_J_J_AMD_5_ADDED_STAFF_LEAF.roles]);
    expect(CUT_J_J_AMD_5_MEMBERS_LEAVES.at(-1)?.key).toBe(CUT_J_J_AMD_5_ADDED_STAFF_LEAF.key);
    expect(
      collectAdminMenuPathEntries(adminMenu).filter((e) => e.path === "/admin/staff").map((e) => e.key)
    ).toEqual([CUT_J_J_AMD_5_ADDED_STAFF_LEAF.key]);
    expect(workspaceOf("/admin/staff")).toBe("members");

    expect(findAdminMenuByKey(adminMenu, "promotion")).toBeUndefined();
    expect(liveTree("system")).toEqual(
      CUT_J_J_AMD_5_SYSTEM_TREE.map((n) => ({ key: n.key, children: [...n.children] }))
    );
    expect(liveTree("ads").slice(-CUT_J_STAGE4_ADS_SECTIONS.length)).toEqual(
      CUT_J_STAGE4_ADS_SECTIONS.map((n) => ({ key: n.key, children: [...n.children] }))
    );
    for (const ws of ["ads", "system"]) {
      for (const section of findAdminMenuByKey(adminMenu, ws)?.children ?? []) {
        if (section.children?.length) expect(section.path).toBeUndefined();
      }
    }
    for (const moved of CUT_J_STAGE4_MOVED_LEAVES) {
      const node = findAdminMenuByKey(adminMenu, moved.key);
      expect(node?.path, moved.key).toBeTruthy();
      expect(workspaceOf(node!.path!), moved.key).toBe(moved.workspace);
      const parent = findAdminMenuByKey(adminMenu, moved.parent);
      expect((parent?.children ?? []).map((c) => c.key), moved.key).toContain(moved.key);
    }
    for (const k of CUT_J_J_AMD_5_REMOVED_SECTIONS) {
      expect(findAdminMenuByKey(adminMenu, k), k).toBeUndefined();
    }
  });

  it("감사 v3 (2026-12-02) → 4단계: 시스템 6묶음 · 내부 도구·옛 시스템 화면은 코드 삭제(404) · 최고관리자 전용 leaf 유지", () => {
    const system = findAdminMenuByKey(adminMenu, "system");
    expect((system?.children ?? []).map((c) => c.key)).toEqual(CUT_J_J_AMD_5_SYSTEM_TREE.map((n) => n.key));
    expect(findAdminMenuByKey(adminMenu, "platform-system")).toBeUndefined();
    const leafPaths = collectAdminMenuPathEntries(adminMenu).map((e) => e.path);
    for (const p of CUT_J_SYSTEM_V3_DELETED_ROUTES) {
      expect(leafPaths, p).not.toContain(p);
      expect(existsSync(path.join(ROOT, `app${p}/page.tsx`)), p).toBe(false);
    }
    for (const role of ["admin", "operator", "viewer"] as const) {
      const filtered = filterMenuByRole(adminMenu, role);
      for (const key of CUT_J_J_AMD_5_MASTER_ONLY_SYSTEM_LEAVES) {
        expect(findAdminMenuByKey(filtered, key), `${role}:${key}`).toBeUndefined();
      }
    }
    // J-AMD-4 unchanged: chat guide stays in chat.
    expect(workspaceOf("/admin/docs/chat")).toBe("messenger");
  });

  it("app-meta (앱 버전·업데이트) is shown in the system sidebar (2026-10-30 Owner)", () => {
    const publicMenu = filterMenuForPublicSidebar(adminMenu);
    for (const leaf of CUT_J_J_AMD_5_UNHIDDEN_LEAVES) {
      const node = findAdminMenuByKey(adminMenu, leaf.key);
      expect(node?.path).toBe(leaf.path);
      expect(node?.sidebarPublic).not.toBe(false);
      expect(findAdminMenuByKey(publicMenu, leaf.key)?.path).toBe(leaf.path);
      expect(workspaceOf(leaf.path)).toBe("system");
    }
  });

  it("J-AMD-5 hidden (O-8) and removed duplicate leaves keep URLs reachable", () => {
    const publicMenu = filterMenuForPublicSidebar(adminMenu);
    // 감사 v3 (2026-12-02): 숨김 leaf 는 모두 코드 삭제 (시스템 5 · FAQ) — 남은 숨김 0
    expect(CUT_J_J_AMD_5_HIDDEN_LEAVES).toHaveLength(0);
    expect(publicMenu.length).toBeGreaterThan(0);
    const leafPaths = collectAdminMenuPathEntries(adminMenu).map((e) => e.path);
    for (const removed of CUT_J_J_AMD_5_REMOVED_LEAVES) {
      expect(findAdminMenuByKey(adminMenu, removed.key)).toBeUndefined();
      expect(leafPaths).not.toContain(removed.path);
      const cover = findAdminMenuByKey(adminMenu, removed.coveredBy);
      expect(cover?.path).toBeTruthy();
      if (removed.via === "matchPaths" && landing(removed.path) === removed.path) expect(cover?.matchPaths ?? []).toContain(removed.path);
      expect(activeLeafKeys(removed.path), removed.path).toEqual([removed.coveredBy]);
    }
    expect(workspaceOf("/admin/platform-promotion/notifications")).toBe("notifications");
    expect(workspaceOf("/admin/categories")).toBe("trade");
  });

  it("J-AMD-5 195 pre-amendment leaves: every old path still resolves to an active menu entry", () => {
    // − 옛 모임 leaf 3개(모임 신고·모임 관리·모임 기록) — 옛 모임 기능 삭제 (Owner 2026-11-12) = 192.
    expect(ADMIN_MENU_PRE_J_AMD_5_LEAVES).toHaveLength(192);
    const leaves = walkLeaves(adminMenu);
    const removedByPath = new Map<string, (typeof CUT_J_J_AMD_5_REMOVED_LEAVES)[number]>(
      CUT_J_J_AMD_5_REMOVED_LEAVES.map((r) => [r.path, r])
    );
    const redirected = new Set<string>([
      ...CUT_J_ADS_CONSOLE_REDIRECTED_PATHS,
      ...CUT_J_NOTIFICATIONS_S1_REDIRECTED_PATHS,
      // 어드민 감사 4단계: 프로모션 홈 · 옛 주문 채팅 목록 2 · 회원 운영 이력 (lib/admin/admin-menu-legacy-redirects.ts)
      ...CUT_J_STAGE4_REDIRECTED_PATHS.filter((p) => !p.includes("?")),
    ]);
    const deletedV3 = new Set<string>(CUT_J_PLATFORM_V3_DELETED_LEAVES.map((d) => d.path));
    for (const old of ADMIN_MENU_PRE_J_AMD_5_LEAVES) {
      // 플랫폼 감사 v3 §7 (2026-12-02): 코드 삭제한 leaf — 메뉴·페이지가 없어야 한다
      if (old.path != null && deletedV3.has(old.path)) {
        expect(findAdminMenuByKey(adminMenu, old.key), old.key).toBeUndefined();
        expect(existsSync(path.join(ROOT, `app${old.path}/page.tsx`)), old.path).toBe(false);
        continue;
      }
      if (old.path == null) {
        // Path-less legacy keys (ads-platform-*) — 광고 어드민 통합 (2026-12-01) 으로 숨김 legacy 묶음 삭제
        if (old.key.startsWith("ads-")) continue;
        expect(findAdminMenuByKey(adminMenu, old.key)?.key, old.key).toBe(old.key);
        continue;
      }
      // 광고 어드민 통합 (2026-12-01): 옛 광고 목록 주소는 새 화면으로 넘긴다 (page.tsx redirect · 거름 유지)
      const base = old.path.split(/[?#]/)[0];
      // 감사 v3 (2026-12-02): 내부 도구·옛 시스템 화면은 코드 삭제 — 주소 404 (저장된 링크 0건, Owner 수용)
      if ((CUT_J_SYSTEM_V3_DELETED_ROUTES as readonly string[]).includes(base)) {
        expect(existsSync(path.join(ROOT, `app${base}/page.tsx`)), base).toBe(false);
        continue;
      }
      // 어드민 감사 4단계 NS10: 고객센터 매장 문의 사본(쿼리 주소) → 배달·매장 › 매장 문의 (support page.tsx 서버 이동)
      if ((CUT_J_STAGE4_REDIRECTED_PATHS as readonly string[]).includes(old.path)) {
        // 어드민 감사 9단계 L6: page.tsx redirect(쿼리 조립) 또는 next.config 이동 표
        const page = path.join(ROOT, `app${base}/page.tsx`);
        if (existsSync(page) && readFileSync(page, "utf8").includes("redirect(")) continue;
        expect(legacyRedirectDestination(old.path), old.path).toBeTruthy();
        continue;
      }
      if (redirected.has(base)) {
        // 어드민 감사 9단계 L6: page.tsx redirect 또는 next.config 이동 표(config/admin-legacy-redirects.json)
        const page = path.join(ROOT, `app${base}/page.tsx`);
        if (existsSync(page)) expect(readFileSync(page, "utf8"), base).toContain("redirect(");
        else expect(legacyRedirectDestination(base), base).toBeTruthy();
        continue;
      }
      const direct = leaves.find(
        (l) => l.path === old.path || (l.matchPaths ?? []).includes(old.path!)
      );
      const removed = removedByPath.get(old.path);
      // 마무리 R1: 화면 없는 옛 주소 — next.config 이동 표가 넘기고 도착 화면의 원래 메뉴가 강조된다. 그 옛 leaf 는 삭제(별칭 0)
      // (`delivery-bottom-nav` = `/admin/stores/bottom-nav` → 시스템 › 하단 탭 `/admin/menus/main-bottom-nav`)
      const configDest =
        direct == null && removed == null && !existsSync(path.join(ROOT, `app${base}/page.tsx`))
          ? legacyRedirectDestination(base)
          : undefined;
      if (configDest) {
        expect(findAdminMenuByKey(adminMenu, old.key), old.key).toBeUndefined();
        expect(activeLeafKeys(configDest).length, `not highlightable ${configDest}`).toBeGreaterThan(0);
        continue;
      }
      expect(direct != null || removed != null, `uncovered ${old.path}`).toBe(true);
      // 앱 진입 어드민 v3 (2026-11-17): 옮긴 leaf 는 새 key 가 같은 URL 을 맡는다
      const moved =
        CUT_J_APP_ENTRY_V3_MOVED_LEAVES.find((m) => m.oldKey === old.key) ??
        CUT_J_ADS_CONSOLE_ABSORBED_LEAVES.find((m) => m.oldKey === old.key) ??
        CUT_J_INFO_SHARE_ABSORBED_LEAVES.find((m) => m.oldKey === old.key) ??
        CUT_J_STAGE4_ABSORBED_LEAVES.find((m) => m.oldKey === old.key);
      if (!removed) {
        const expectedKey = moved?.newKey ?? old.key;
        expect(findAdminMenuByKey(adminMenu, expectedKey)?.key, old.key).toBe(expectedKey);
      }
      expect(activeLeafKeys(old.path).length, `not highlightable ${old.path}`).toBeGreaterThan(0);
    }
    // J-AMD-5 added the two member sub-screen leaves + F3 「관리자 계정·권한」 (195 − 3 removed + 3 added = 195).
    // + P-7 (2026-10-27, Owner 승인 계획안 v3) 거래 「샘플 상품」 `/admin/trade/showcase` = 196.
    // + 5-G (2026-10-29, Owner 승인 v3 설계) 배달 「배달 화면 구성」 `/admin/delivery-screens` = 197.
    // + Admin IA R1 (2026-10-30, Owner 권장안 승인) 회원 혜택 · 배달 광고 진입 · 배너 현황 · 배너 진입 2 = 202.
    // + v6 (2026-10-30, Owner 승인) 배달 「메뉴 관리」 `/admin/delivery-menus` = 203.
    // + 재감사 (2026-10-30 Owner 승인) 별칭 진입점: 광고·배너 11 · 리뷰 2 · 카테고리 3 · 도메인 광고(배달 3 + 거래 4 + 커뮤니티 4) = 230.
    // + 고객지원 「이의신청 (전체)」·「매장 문의 (조회)」 = 232.
    // + 재감사 B 도메인 「이벤트」 별칭 (배달·거래·커뮤니티 `/admin/platform-events?domain=`) = 235.
    // − 알림 발송 v3 (2026-10-30 Owner 승인) 광고·배너 「홍보 발송」 별칭 삭제 (알림 › 푸시·알림 발송 한 곳) = 234.
    // + Owner 결정 O-6 (2026-11-03) 도메인 신청 처리 별칭: 배달 2(매장 홍보·사장님 팝업) + 거래 1(회원 배너) + 커뮤니티 2(회원 배너·상위노출 가격) = 239.
    // + Apple IAP (2026-11-05 Owner 최종 구현 지시) 결제·정산 「Apple 결제 검토」 `/admin/apple-iap` = 240.
    // + 광고 원장 §5 (Owner 「설계안대로 진행」 2026-11-07): 공통 「충전·문의」 1 + 도메인 원장 별칭 5(배달·거래·커뮤니티·플랫폼 운영·내정보)
    //   + 배달 숨김 화면 별칭 3(운영 목록·Cash 충전 대기열·상품 가격) + Cash 충전 대기열 원래 leaf 1(숨김) = 250.
    // + 앱 홈 「홈 구성」 `/admin/menus/home-layout` (Owner 「구현 시작」 2026-11-09) = 251.
    // + 배달 매장 「입점 계약」 `/admin/stores/partner-agreements` (설계 v2 §4-5, 2026-11-10) = 252.
    // + 배달 매장 「매장 공지」 `/admin/stores/owner-notices` (설계 v3.2 §3-4, 2026-11-10) = 253.
    // + 고객지원 「문의 유형 관리」 `/admin/support/categories` (고객센터 접수형 3단계, 2026-11-10) = 254.
    // − 시스템 「배포」 `/admin/system/deploy` (수동 Promote 폐지, 배포 구조 7단계 2026-11-11) = 253.
    // − 커뮤니티 모임 leaf 3개(모임 신고·모임 관리·모임 기록) — 옛 모임 기능 삭제 (Owner 2026-11-12) = 250.
    // + 커뮤니티 「모임」 6개(모임 목록·모임 신고·모임장 변경 요청·제재 이력·카테고리·운영 정책) — 신규 모임 어드민 M5 (설계 moim §8, 2026-11-12) = 256.
    // 앱 진입 어드민 v3 (Owner 2026-11-17 「v3대로 진행」): 프로모션 › 앱 화면 구성의 OS 시작 화면·인트로·앱 첫 진입 화면 3개 삭제
    //   + 광고·배너 별칭 「앱 첫 진입 화면」 삭제 + 「한눈에 보기」 추가 = 253.
    // + 커뮤니티 「라운지 배너 자리」 `/admin/advertising/lounge-slots` (Owner 승인 2026-11-30) = 254.
    // 광고 어드민 통합 (Owner 「권장안대로 승인」 2026-12-01 · 설계 v3 §4): 광고·배너 = 10개 메뉴(숨김 legacy·섹션 정리) ·
    //   도메인 메뉴 광고 링크 하나씩 · 팝업·당겨서 새로고침·내정보 배너 목록 leaf 삭제(옛 주소 = 새 화면으로 넘김) = 206.
    // − 플랫폼 운영 「이벤트 배너」(`/admin/platform-promotion/banners`) 독립 메뉴 삭제 → 전체 광고 `?kind=event_hero` (감사 보완 2026-12-01) = 205.
    // − 쿠폰 운영·상품권·기획 프로모션 별칭 3개 삭제 — 원래 메뉴를 플랫폼 운영 한 곳으로 옮기고 DIPICK 중복 제거 (2026-12-01) = 202.
    // − 포인트 충전 leaf 3개(재무 · 마켓 · 정보공유) — 충전 승인 = 광고·배너 한 곳, 옛 주소는 넘김 (광고 설계 v4 7-18 · 2026-12-01) = 199.
    // − 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 별칭 12개(리뷰 2 · 도메인 이벤트 3 · 도메인 광고 4 ·
    //   카테고리 3) + 시스템 「모니터링」(같은 화면 #monitoring) + 고객지원 「전체 처리 대기함」(시스템과 같은 화면) = 185.
    // − 플랫폼 감사 v3 §7 (Owner 「권장안대로 진행」 2026-12-02): 추천 6 · MY 섹션·MY 서비스 · FAQ 코드 삭제 = 176.
    // − 시스템 감사 v3 (Owner 2026-12-02): 내부 도구 24 · 옛 시스템 상태 · 긴급 조치 · 운영 가이드 · 국가 · 언어 코드 삭제(− 29)
    //   + 회원·권한 「CREW REP 정책」(+ 1) = 148.
    // − 정보 공유 「모임 신고」 leaf (신고함 모임 탭으로 합침) − 1 · + 정보 공유 단독 운영 계획안 v2 §5-2 (Owner 2026-12-02 「계획안 시안대로」):
    //   광고 (공통) 범위판 6 · 충전 신청 1 · 알림 (공통) 3 · − 공지·고정(게시글 탭) 1 = 156.
    // + DIPICK 어드민 감사 v2 §9 (Owner 「구현 승인」 2026-12-02): 수수료·정산 › 수수료 무료·감면 1 = 157.
    // − 마켓 재감사 v2 §5 (Owner 「구현 승인」 2026-12-02): 마켓 「채팅 신고」(거래 신고 탭으로) · 메신저 「마켓」(거래 채팅방 한 곳) = 155.
    // + DIPICK 감사 v2 남은 결함 (2026-12-02): 주문 고객 1 · 배달 시간 기준 1 = 157.
    // + telRING SSOT (Owner 2026-12-02 「설계안과 시안대로 구현」): 신고·제재 › 채팅 이용 제한 · 설정·점검 › 연락처 동기화 설정 = 159.
    // + 알림 감사 2026-12-02 1단계 (Owner 「1단계 진행」): 알림 › 발송 내역 · 자동 알림 현황 = 161.
    // 어드민 감사 4단계 (2026-12-03): − 프로모션 홈 · 고객센터 매장 문의 사본 · telRING 배달 주문 + 시스템 › 자료 › 보관 기록 = 159.
    // 어드민 감사 6단계 (2026-12-03 · §5-6 G11): + 마켓 광고·홍보 범위판 6 · 마켓 충전 신청 1 · 배달 광고 범위판 5 = 171.
    // 어드민 감사 8단계 (2026-12-04 · R1): + 시스템 › 자료 › 보관 기간 = 172.
    // 마무리 R1 (2026-12-04): − 배달·매장 「하단 메뉴」(숨김, 시스템 › 하단 탭과 같은 화면) = 171.
    expect(leaves).toHaveLength(171);
    // 원래 메뉴 leaf = 203 − (`?from=` 진입점 3개[프로모션·마이페이지 배너, 배달 광고]가 별칭으로 바뀜) + 고객지원 보기 2개 = 202
    // + Apple 결제 검토 = 203 · + 광고 「충전·문의」·Cash 충전 대기열(숨김)(2026-11-07) = 205
    // + 홈 구성 = 206 · + 입점 계약 = 207 · + 매장 공지 = 208 · + 고객지원 문의 유형 관리 = 209 · − 배포 = 208 · − 모임 3 = 205
    // + 신규 모임 어드민 6 (M5) = 211
    // 앱 진입 v3: 프로모션 원래 메뉴 3개 삭제 − 3 · 광고·배너 OS 시작 화면·인트로가 원래 메뉴로 + 2 · 한눈에 보기 + 1 = 211
    // + 라운지 배너 자리 = 212
    // 광고 어드민 통합 (2026-12-01): 원래 메뉴 leaf = 191 (광고·배너 10 · 숨김 legacy 삭제 · 옛 목록 leaf 삭제)
    // − 이벤트 배너 독립 메뉴 삭제 (감사 보완 2026-12-01) = 190
    // − 포인트 충전 원래 메뉴 leaf 3개 (광고 설계 v4 7-18) = 187
    // − 감사 v2 (2026-12-01): 모니터링 · 고객지원 전체 처리 대기함 = 185 (별칭 0 — 전부 원래 메뉴)
    // − 플랫폼 감사 v3 §7 (2026-12-02): 추천 6 · MY 섹션·MY 서비스 · FAQ = 176
    // − 시스템 감사 v3 (2026-12-02): 시스템 숨김 화면 29 삭제 + CREW REP 정책 1 = 148
    // − 정보 공유 모임 신고 1 + 범위판 10 − 공지·고정 1 = 156 (범위판은 정보 공유 주소 아래 원래 메뉴 — 별칭 아님)
    // + DIPICK 수수료 무료·감면 1 (감사 v2 §9, 2026-12-02) = 157
    // − 마켓 재감사 v2 (2026-12-02): 채팅 신고 · 메신저 마켓 = 155
    // + 주문 고객 · 배달 시간 기준 = 157
    // + telRING SSOT (2026-12-02): 채팅 이용 제한 · 연락처 동기화 설정 = 159
    // + 알림 › 발송 내역 · 자동 알림 현황 (알림 감사 2026-12-02 1단계) = 161
    // 어드민 감사 4단계: − 3 + 1 = 159
    // 어드민 감사 6단계: + 마켓 범위판 6 · 마켓 충전 신청 1 · 배달 범위판 5 = 171 (범위판 = 원래 메뉴, 별칭 아님)
    // 어드민 감사 8단계 R1: + 시스템 › 자료 › 보관 기간 = 172
    // 마무리 R1: − 배달·매장 「하단 메뉴」(숨김 · 옛 화면 삭제로 시스템 › 하단 탭과 같은 화면) = 171 (별칭 0 유지)
    expect(leaves.filter((l) => !l.entryAlias)).toHaveLength(171);
    expect(leaves.filter((l) => l.entryAlias)).toHaveLength(0);
  });

  it("앱 진입 어드민 v3 §A — 광고·배너 › 앱 진입 한 묶음 · 중복 leaf 없음 · 옛 주소 이동", () => {
    const section = findAdminMenuByKey(adminMenu, CUT_J_APP_ENTRY_V3_SECTION.key);
    expect(section?.path).toBeUndefined();
    expect((section?.children ?? []).map((c) => c.key)).toEqual([...CUT_J_APP_ENTRY_V3_SECTION.children]);
    const entries = collectAdminMenuPathEntries(adminMenu);
    // 광고 어드민 통합 (2026-12-01): OS 시작 화면·한눈에 보기 = 플랫폼 운영 · 인트로 = 광고 종류(광고·배너 › 전체 광고 강조)
    // 어드민 감사 4단계 (2026-12-03): 플랫폼 운영 탭 삭제 → 앱 진입 묶음은 광고·이벤트
    for (const p of ["/admin/platform-promotion/os-start", "/admin/platform-promotion/entry"]) {
      expect(entries.filter((e) => e.path === p).map((e) => e.key), p).toHaveLength(1);
      expect(workspaceOf(p), p).toBe(CUT_J_APP_ENTRY_V3_SECTION.workspace);
    }
    expect(workspaceOf("/admin/platform-promotion/intro")).toBe("ads");
    expect(entries.some((e) => e.path === "/admin/settings/startup-config")).toBe(false);
    for (const m of CUT_J_APP_ENTRY_V3_MOVED_LEAVES) {
      expect(findAdminMenuByKey(adminMenu, m.oldKey), m.oldKey).toBeUndefined();
      expect(activeLeafKeys(m.path), m.path).toEqual([m.newKey]);
    }
    // 어드민 감사 9단계 L6: 옛 주소 이동 = next.config 이동 표
    expect(legacyRedirectDestination("/admin/settings/startup-config")).toBe("/admin/platform-promotion/os-start");
    // 광고 어드민 통합 (2026-12-01): 팝업 목록 메뉴 없음 — 전체 광고(종류 팝업) · 도메인 메뉴는 광고 링크 하나
    expect(findAdminMenuByKey(adminMenu, "ads-popups-popup")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "promotion-popup")).toBeUndefined();
    for (const d of ["delivery", "trade", "community"]) {
      expect(findAdminMenuByKey(adminMenu, `${d}-popups`)).toBeUndefined();
    }
    // 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 도메인 광고 별칭 삭제 — 광고는 광고·배너 › 전체 광고 한 곳
    // 예외: 정보 공유 단독 운영 (Owner 2026-12-02 「정보 공유에서도, 공통에서도 관리」) — 별칭이 아니라 정보 공유 주소 아래 범위판
    expect(findAdminMenuByKey(adminMenu, "community-ads-ledger")?.path).toBe("/admin/community/ads");
    // 어드민 감사 6단계 (§9 결정 1 · 2026-12-03): 마켓·배달도 같은 범위판 (별칭 아님 · 서비스 주소 아래) — 「별칭 삭제」 고정을 바꿈
    expect(findAdminMenuByKey(adminMenu, "trade-ads-ledger")?.path).toBe("/admin/trade/ads");
    expect(findAdminMenuByKey(adminMenu, "delivery-ads-ledger")?.path).toBe("/admin/delivery/ads");
  });

  it("J21–J34 operational findability primary paths", () => {
    const findability: Record<string, { workspace: string; route: string }> = {
      J21_cash: { workspace: "finance", route: "/admin/finance" },
      J22_coin: { workspace: "finance", route: "/admin/finance" },
      // 광고 어드민 통합 (2026-12-01): 광고 = 광고·배너 › 전체 광고 (옛 목록 주소는 넘김 · 편집 상세는 광고·배너)
      J23_delivery_ad: { workspace: "ads", route: "/admin/advertising/ads" },
      J24_banner: { workspace: "ads", route: "/admin/delivery-ads/abc" },
      J25_popup: { workspace: "ads", route: "/admin/platform-popup/abc" },
      // 어드민 감사 4단계: 이벤트 = 광고·이벤트
      J25b_events: { workspace: "ads", route: "/admin/platform-events" },
      J26_feed: { workspace: "ads", route: "/admin/feed-ads/abc/edit" },
      J27_member_support: { workspace: "support", route: "/admin/support" },
      J28_store_support: { workspace: "support", route: "/admin/support" },
      J29_home: { workspace: "delivery", route: "/admin/stores-home-shelves" },
      J30_category: { workspace: "delivery", route: "/admin/stores-category-policy" },
      J31_store: { workspace: "delivery", route: "/admin/stores" },
      J32_partner: { workspace: "ads", route: "/admin/delivery-ads/commercial-settings" },
      J33_notification: { workspace: "notifications", route: "/admin/notifications" },
      J34_reset: { workspace: "system", route: "/admin/system/data-reset" },
    };
    for (const [id, { workspace, route }] of Object.entries(findability)) {
      expect(workspaceOf(route), id).toBe(workspace);
    }
  });

  it("dissolves growth/common; keeps CUT J workspace order", () => {
    expect(adminMenu.map((w) => w.key)).toEqual([...CUT_J_WORKSPACE_ORDER]);
    expect(findAdminMenuByKey(adminMenu, "growth")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "common")).toBeUndefined();
  });

  it("forbids parallel shell routes and preserves CUT I carry honesty", () => {
    for (const shell of CUT_J_NAV_SSOT.newShellRoutesForbidden) {
      const rel = path.join(ROOT, "app", ...shell.slice(1).split("/"), "page.tsx");
      expect(existsSync(rel), shell).toBe(false);
    }
    expect(CUT_I_CARRY_INTO_J.financeF1F3F4F7).toBe("NOT_PROVEN");
    expect(CUT_I_CARRY_INTO_J.coinSaleRecognition).toBe("NOT_PROVEN");
    expect(CUT_I_CARRY_INTO_J.adsApplyActiveApp).toBe("NOT_PROVEN");
    expect(CUT_I_CARRY_INTO_J.pauseResumeEnd).toBe("NOT_PROVEN");
    expect(CUT_I_CARRY_INTO_J.popupRuntime).toBe("NOT_PROVEN");
    expect(CUT_I_CARRY_INTO_J.resetStorage).toBe("NOT_IMPLEMENTED");
    expect(CUT_I_CARRY_INTO_J.resetAuth).toBe("NOT_IMPLEMENTED");
  });
});
