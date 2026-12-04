/**
 * 어드민 감사 4단계 — 상단 탭·메뉴 재구성 계약 (설계 §1-2 · §1-3 · §5-4 · NS10 · L5 · G9).
 * - 상단 탭 11개 · 순서 · 묶음(DIBAY 공통 7 | 서비스 4) · 「프로모션」 탭 없음
 * - 옮긴 메뉴의 위치 (키·주소 불변)
 * - 옛 메뉴 주소(4단계 전 161개)마다 지금 메뉴에 있거나 이동 규칙이 있다
 * - 이동 규칙의 도착 주소는 출발 주소를 열던 관리자가 모두 연다 (권한 판정 불변)
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adminMenu, collectAdminMenuPathEntries, type AdminMenuItem } from "@/components/admin/admin-menu";
import {
  ADMIN_WORKSPACE_GROUP_BY_ID,
  listAdminWorkspaces,
  resolveActiveWorkspace,
} from "@/lib/admin/admin-workspace-routing";
import { ADMIN_MENU_LEGACY_REDIRECTS } from "@/lib/admin/admin-menu-legacy-redirects";
import {
  canAccessAdminRoute,
  resolveAdminRouteAccess,
  type AdminRouteAccessActor,
} from "@/lib/admin/access/admin-route-access";

const ROOT = process.cwd();

const COMMON = ["dashboard", "members", "finance", "ads", "support", "notifications", "system"] as const;
const SERVICE = ["delivery", "trade", "community", "messenger"] as const;

/** 4단계 전 메뉴 leaf 주소 161개 (fix/admin-dashboard-counts 위 `collectAdminMenuPathEntries` 별칭 포함) */
const PRE_STAGE4_MENU_PATHS = [
  "/admin", "/admin/users", "/admin/users/phone-verification", "/admin/users/deletion-requests", "/admin/users/crew-rep-policy",
  "/admin/member-benefits", "/admin/reports", "/admin/reports/log", "/admin/audit-logs", "/admin/staff", "/admin/delivery",
  "/admin/stores", "/admin/stores/partner-agreements", "/admin/stores/owner-notices", "/admin/business", "/admin/store-products",
  "/admin/store-inquiries", "/admin/store-reports", "/admin/store-reviews", "/admin/stores/orders",
  "/admin/store-orders?queue=admin_attention&period=last_7_days", "/admin/stores/orders/cancellations",
  "/admin/stores/orders/refunds", "/admin/stores/orders/logs", "/admin/stores/orders/buyers", "/admin/order-chats",
  "/admin/ops-console", "/admin/delivery-operations", "/admin/delivery-riders", "/admin/delivery-alerts",
  "/admin/delivery-auto-actions", "/admin/delivery-release-gate", "/admin/store-fee-policies", "/admin/store-fee-reliefs",
  "/admin/store-settlements", "/admin/delivery-screens", "/admin/delivery-menus", "/admin/stores-home-shelves",
  "/admin/stores/application-settings?menu=stores&focus=category", "/admin/stores/application-settings?menu=stores&focus=topic",
  "/admin/stores-category-policy", "/admin/stores/bottom-nav", "/admin/store-payment-events", "/admin/delivery-distance",
  "/admin/stores/application-settings?menu=ride", "/admin/stores/application-settings?menu=alerts", "/admin/commerce-settings",
  "/admin/trade", "/admin/posts-management", "/admin/menus/trade", "/admin/trade-flow", "/admin/reviews", "/admin/chats/trade",
  "/admin/trade/reports", "/admin/trade/restrictions", "/admin/trade/support?type=appeal", "/admin/trade/members",
  "/admin/trade/points", "/admin/trade/support", "/admin/trade/settings", "/admin/trade/regions", "/admin/trade/showcase",
  "/admin/trade/audit", "/admin/community", "/admin/community/stats", "/admin/community/audit", "/admin/community/reports",
  "/admin/community/appeals", "/admin/community/restrictions", "/admin/community/posts", "/admin/community/comments",
  "/admin/community/external-import", "/admin/community/moims", "/admin/community/moims/host-requests",
  "/admin/community/moims/sanctions", "/admin/community/moims/categories", "/admin/community/moims/policies",
  "/admin/community/members", "/admin/community/ads", "/admin/community/ads/approvals", "/admin/community/ads/placements",
  "/admin/community/ads/products", "/admin/community/events", "/admin/community/ads/new", "/admin/community/points",
  "/admin/community/point-charges", "/admin/community/point-policies", "/admin/community/support",
  "/admin/community/notifications/new", "/admin/community/notifications", "/admin/community/notifications/templates",
  "/admin/community/topics", "/admin/community/sections", "/admin/community/settings", "/admin/messenger",
  "/admin/chats/reported?type=messenger", "/admin/chats/restrictions", "/admin/chats", "/admin/chats?type=general_direct",
  "/admin/chats?type=group", "/admin/chats?type=store_order", "/admin/chats/calls", "/admin/messenger/contacts",
  "/admin/chats/messenger-performance", "/admin/docs/chat", "/admin/finance", "/admin/points/ledger", "/admin/point-plans",
  "/admin/point-policies", "/admin/point-executions", "/admin/points/expire", "/admin/apple-iap", "/admin/finance/transactions",
  "/admin/finance/stores", "/admin/finance/orders", "/admin/finance/transactions?wallet=COIN",
  "/admin/finance/transactions?wallet=CASH", "/admin/finance/outstanding", "/admin/finance/ads",
  "/admin/finance/withdrawals?status=REQUESTED", "/admin/finance/settings", "/admin/advertising", "/admin/advertising/ads",
  "/admin/advertising/approvals", "/admin/advertising/new", "/admin/advertising/products", "/admin/advertising/placements",
  "/admin/advertising/sanctions", "/admin/advertising/payments", "/admin/advertising/charges", "/admin/advertising/history",
  "/admin/platform-promotion", "/admin/platform-events", "/admin/platform-event-owner-requests", "/admin/store-coupon-control",
  "/admin/gift-certificates", "/admin/store-discovery", "/admin/platform-promotion/entry", "/admin/platform-promotion/os-start",
  "/admin/menus/main-bottom-nav", "/admin/menus/home-layout", "/admin/app/notices", "/admin/app/legal", "/admin/app/business",
  "/admin/support", "/admin/support?type=appeal", "/admin/support?view=store_inquiries", "/admin/support/archive",
  "/admin/support/categories", "/admin/inbox", "/admin/notifications", "/admin/notifications/history",
  "/admin/notifications/auto", "/admin/notifications/sounds", "/admin/push-devices", "/admin/customer-platform",
  "/admin/runtime-health", "/admin/settings", "/admin/settings/auth", "/admin/system/data-reset", "/admin/app/meta",
] as const;

function findPath(key: string, nodes: AdminMenuItem[] = adminMenu, trail: string[] = []): string[] | null {
  for (const n of nodes) {
    const next = [...trail, n.key];
    if (n.key === key) return next;
    if (n.children?.length) {
      const hit = findPath(key, n.children, next);
      if (hit) return hit;
    }
  }
  return null;
}

function findNode(key: string, nodes: AdminMenuItem[] = adminMenu): AdminMenuItem | null {
  for (const n of nodes) {
    if (n.key === key) return n;
    const hit = n.children?.length ? findNode(key, n.children) : null;
    if (hit) return hit;
  }
  return null;
}

function allMatchPaths(nodes: AdminMenuItem[] = adminMenu): string[] {
  const out: string[] = [];
  for (const n of nodes) {
    out.push(...(n.matchPaths ?? []));
    if (n.children?.length) out.push(...allMatchPaths(n.children));
  }
  return out;
}

const SAMPLE_PERMISSIONS = [
  "users", "reports", "business", "products", "chats", "ads", "support", "settings", "manage", "point", "finance",
  "community", "moim",
] as const;

function sampleActors(): AdminRouteAccessActor[] {
  const actors: AdminRouteAccessActor[] = [
    { role: "super_admin", permissions: [] },
    { role: "admin", permissions: [] },
  ];
  for (const p of SAMPLE_PERMISSIONS) actors.push({ role: "admin", permissions: [p] });
  return actors;
}

describe("4단계 상단 탭 11개 (설계 §1-2)", () => {
  it("탭 순서 = DIBAY 공통 7 → 서비스 4, 「프로모션」 없음", () => {
    expect(adminMenu.map((w) => w.key)).toEqual([...COMMON, ...SERVICE]);
    expect(adminMenu.some((w) => w.key === "promotion")).toBe(false);
    expect(listAdminWorkspaces("master").map((w) => w.id)).toEqual([...COMMON, ...SERVICE]);
  });

  it("묶음 = 공통 | 서비스 — 탭 막대가 묶음을 나눈다", () => {
    for (const id of COMMON) expect(ADMIN_WORKSPACE_GROUP_BY_ID[id]).toBe("common");
    for (const id of SERVICE) expect(ADMIN_WORKSPACE_GROUP_BY_ID[id]).toBe("service");
    expect(listAdminWorkspaces("master").map((w) => w.group)).toEqual([
      ...COMMON.map(() => "common"),
      ...SERVICE.map(() => "service"),
    ]);
    const nav = readFileSync(join(ROOT, "components/admin/shell/AdminWorkspaceNav.tsx"), "utf8");
    expect(nav).toContain("data-admin-workspace-group");
    expect(nav).toContain("admin_shell_workspace_group_common");
    expect(nav).toContain("admin_shell_workspace_group_service");
  });
});

describe("4단계 옮긴 메뉴 위치 (설계 §1-3 이동·통합)", () => {
  const cases: Array<[string, string, string?]> = [
    // 프로모션 → 광고·이벤트
    ["promotion-events", "ads"],
    ["promotion-owner-requests", "ads"],
    ["ads-entry-overview", "ads"],
    ["ads-startup-os", "ads"],
    // 프로모션 → 시스템 (앱 설정 · 앱 콘텐츠)
    ["menu-main-bottom-nav", "system", "system-section-app-settings"],
    ["menu-home-layout", "system", "system-section-app-settings"],
    ["settings-general", "system", "system-section-app-settings"],
    ["settings-auth", "system", "system-section-app-settings"],
    ["app-meta", "system", "system-section-app-settings"],
    ["cp-notice", "system", "cp-content"],
    ["cp-legal", "system", "cp-content"],
    ["cp-business", "system", "cp-content"],
    // 프로모션 → 배달·매장 › 광고·홍보
    ["store-coupon-control-center", "delivery", "delivery-section-ad-promo"],
    ["gift-certificates", "delivery", "delivery-section-ad-promo"],
    ["store-promo-control", "delivery", "delivery-section-ad-promo"],
    // 고객센터 → 알림
    ["admin-inbox", "notifications"],
    // 재무 하위 탭 → 시스템 › 자료
    ["system-data-archive", "system", "system-section-data"],
    ["system-prelaunch-reset", "system", "system-section-data"],
    // 배달·매장 → 시스템
    ["delivery-release-gate", "system"],
    // G9 주문 채팅 = 배달·매장 › 주문
    ["delivery-order-chats", "delivery", "delivery-orders"],
  ];
  for (const [key, ws, section] of cases) {
    it(`${key} → ${ws}${section ? ` › ${section}` : ""}`, () => {
      const trail = findPath(key);
      expect(trail?.[0]).toBe(ws);
      if (section) expect(trail).toContain(section);
    });
  }

  it("자료 보관 = 최고관리자만 · 주소 그대로", () => {
    const n = findNode("system-data-archive");
    expect(n?.path).toBe("/admin/finance/archive");
    expect(findNode("system-section-data")?.roles).toEqual(["master"]);
    expect(resolveActiveWorkspace("/admin/finance/archive", "master").id).toBe("system");
  });

  it("NS10 — 고객센터 매장 문의 사본 메뉴 없음, 배달·매장 › 매장 문의 하나", () => {
    expect(findNode("cp-support-store-inquiries")).toBeNull();
    const paths = collectAdminMenuPathEntries(adminMenu, { includeEntryAliases: true }).map((e) => e.path);
    expect(paths).not.toContain("/admin/support?view=store_inquiries");
    expect(paths.filter((p) => p === "/admin/store-inquiries")).toHaveLength(1);
    expect(findPath("store-inquiries-admin")?.[0]).toBe("delivery");
  });

  it("G9 — 주문 채팅 메뉴 하나 (배달·매장), telRING 진입은 같은 주소 = 이 메뉴 (별칭 0 · Owner 2026-12-01 「원래 메뉴 한 곳만」)", () => {
    expect(findNode("delivery-order-chats")?.path).toBe("/admin/chats?type=store_order");
    const all = collectAdminMenuPathEntries(adminMenu, { includeEntryAliases: true }).filter(
      (e) => e.path === "/admin/chats?type=store_order"
    );
    expect(all.map((e) => e.key)).toEqual(["delivery-order-chats"]);
    expect(findNode("delivery-order-chats-messenger")).toBeNull();
    expect(resolveActiveWorkspace("/admin/chats?type=store_order", "master").id).toBe("delivery");
    // telRING 대시보드 「배달 주문」 칸이 여는 주소 = 이 메뉴
    const metrics = readFileSync(join(ROOT, "lib/admin/metrics/chat-metrics.ts"), "utf8");
    expect(metrics).toContain('store_order: "/admin/chats?type=store_order"');
  });

  it("프로모션 홈 메뉴 없음 (광고·이벤트 첫 화면으로 흡수)", () => {
    expect(findNode("promotion-home")).toBeNull();
    expect(listAdminWorkspaces("master").find((w) => w.id === "ads")?.rootPath).toBe("/admin/advertising");
  });

  it("옮긴 화면의 주소는 새 탭에서 열린다", () => {
    const expectWs: Array<[string, string]> = [
      ["/admin/platform-events", "ads"],
      ["/admin/platform-events/abc", "ads"],
      ["/admin/platform-event-owner-requests", "ads"],
      ["/admin/platform-promotion/entry", "ads"],
      ["/admin/platform-promotion/os-start", "ads"],
      ["/admin/menus/main-bottom-nav", "system"],
      ["/admin/menus/home-layout", "system"],
      ["/admin/app/notices", "system"],
      ["/admin/app/legal", "system"],
      ["/admin/app/business", "system"],
      ["/admin/store-coupon-control", "delivery"],
      ["/admin/gift-certificates", "delivery"],
      ["/admin/store-discovery", "delivery"],
      ["/admin/inbox", "notifications"],
      ["/admin/delivery-release-gate", "system"],
    ];
    for (const [path, ws] of expectWs) {
      expect({ path, ws: resolveActiveWorkspace(path, "master").id }).toEqual({ path, ws });
    }
  });
});

describe("4단계 옛 주소 이동 규칙 (즐겨찾기 유지)", () => {
  const redirectFrom = new Set(ADMIN_MENU_LEGACY_REDIRECTS.map((r) => r.from));

  it("이동 규칙 = 프로모션 홈 · 주문 채팅 2곳 · 매장 문의 사본 · 회원 운영 이력", () => {
    expect([...redirectFrom].sort()).toEqual(
      [
        "/admin/chats/business",
        "/admin/order-chats",
        "/admin/platform-promotion",
        "/admin/support?view=store_inquiries",
        "/admin/users/ops-history",
      ].sort()
    );
  });

  it("4단계 전 메뉴 주소 161개는 지금 메뉴에 있거나(leaf·강조 주소) 이동 규칙이 있다", () => {
    expect(PRE_STAGE4_MENU_PATHS).toHaveLength(161);
    const leafPaths = new Set(
      collectAdminMenuPathEntries(adminMenu, { includeEntryAliases: true }).map((e) => e.path)
    );
    const matchPaths = new Set(allMatchPaths());
    // 마무리 R1: 화면 없이 next.config 이동 표가 넘기는 옛 주소(예: `/admin/stores/bottom-nav` → 하단 탭)도 즐겨찾기가 유지된다
    const configFrom = new Set(
      (JSON.parse(readFileSync(join(ROOT, "config/admin-legacy-redirects.json"), "utf8")) as Array<{ source: string }>).map((r) => r.source)
    );
    const missing = PRE_STAGE4_MENU_PATHS.filter(
      (p) => !leafPaths.has(p) && !matchPaths.has(p) && !redirectFrom.has(p) && !configFrom.has(p)
    );
    expect(missing).toEqual([]);
  });

  it("이동 규칙마다 옛 주소 화면(또는 next.config 이동 표)이 그 도착 주소로 redirect 한다", () => {
    // 어드민 감사 9단계 L6: 쿼리를 조립하지 않는 옛 주소는 next.config 이동 표(config/admin-legacy-redirects.json)가 넘긴다
    const legacy = JSON.parse(readFileSync(join(ROOT, "config/admin-legacy-redirects.json"), "utf8")) as Array<{
      source: string;
      destination: string;
    }>;
    for (const r of ADMIN_MENU_LEGACY_REDIRECTS) {
      if (!r.page) {
        expect({ from: r.from, to: legacy.find((x) => x.source === r.from)?.destination }).toEqual({ from: r.from, to: r.to });
        continue;
      }
      const file = join(ROOT, r.page);
      expect({ from: r.from, exists: existsSync(file) }).toEqual({ from: r.from, exists: true });
      const src = readFileSync(file, "utf8");
      expect({ from: r.from, redirect: /\bredirect\(/.test(src) }).toEqual({ from: r.from, redirect: true });
      expect({ from: r.from, ssot: src.includes("adminMenuLegacyRedirectTarget") }).toEqual({ from: r.from, ssot: true });
    }
  });

  it("도착 주소는 메뉴 leaf 이고 옛 주소를 열던 관리자는 모두 연다 (권한 판정 불변)", () => {
    const leafPaths = new Set(collectAdminMenuPathEntries().map((e) => e.path));
    for (const r of ADMIN_MENU_LEGACY_REDIRECTS) {
      expect({ to: r.to, leaf: leafPaths.has(r.to) }).toEqual({ to: r.to, leaf: true });
      for (const actor of sampleActors()) {
        if (!canAccessAdminRoute(r.from, actor)) continue;
        expect({ from: r.from, to: r.to, actor, ok: canAccessAdminRoute(r.to, actor) }).toEqual({
          from: r.from,
          to: r.to,
          actor,
          ok: true,
        });
      }
    }
  });

  it("옮긴 메뉴 화면의 접근 판정은 4단계 전과 같다", () => {
    const BEFORE: Record<string, unknown> = {
      "/admin/platform-events": { kind: "any_admin" },
      "/admin/platform-event-owner-requests": { kind: "any_admin" },
      "/admin/platform-promotion/entry": { kind: "any_admin" },
      "/admin/platform-promotion/os-start": { kind: "any_admin" },
      "/admin/menus/main-bottom-nav": { kind: "any_admin" },
      "/admin/menus/home-layout": { kind: "any_admin" },
      "/admin/app/notices": { kind: "any_admin" },
      "/admin/app/legal": { kind: "any_admin" },
      "/admin/app/business": { kind: "any_admin" },
      "/admin/store-coupon-control": { kind: "any_admin" },
      "/admin/gift-certificates": { kind: "permission", key: "business" },
      "/admin/store-discovery": { kind: "any_admin" },
      "/admin/inbox": { kind: "any_admin" },
      "/admin/finance/archive": { kind: "super_admin" },
      "/admin/delivery-release-gate": { kind: "super_admin" },
      "/admin/chats?type=store_order": { kind: "domain", guard: "chat", scope: "store_order" },
    };
    for (const [path, req] of Object.entries(BEFORE)) {
      expect({ path, req: resolveAdminRouteAccess(path).requirement }).toEqual({ path, req });
    }
  });
});
