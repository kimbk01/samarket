import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  adminMenu,
  collectAdminMenuPathEntries,
} from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";

const ROOT = path.resolve(__dirname, "../../..");

/** CUT J — Domain / Common Operation IA · 어드민 감사 4단계 §1-2: DIBAY 공통 7 → 서비스 4 (프로모션 탭 삭제) */
const WORKSPACE_KEYS = [
  "dashboard",
  "members",
  "finance",
  "ads",
  "support",
  "notifications",
  "system",
  "delivery",
  "trade",
  "community",
  "messenger",
] as const;

const REDIRECT_ONLY_PATHS = [
  "/admin/delivery-orders",
  "/admin/delivery/bottom-nav",
  "/admin/menus",
  "/admin/posts",
  "/admin/products",
  "/admin/order-notifications/settings",
  "/admin/operations",
] as const;

function pageExistsForMenuPath(menuPath: string): boolean {
  const base = menuPath.split("#")[0]?.split("?")[0] ?? menuPath;
  if (base === "/admin") {
    return existsSync(path.join(ROOT, "app/admin/page.tsx"));
  }
  if (existsSync(path.join(ROOT, "app", ...base.slice(1).split("/"), "page.tsx"))) return true;
  // 어드민 감사 9단계 L6: 이동만 하던 화면은 next.config 이동 표(config/admin-legacy-redirects.json) — 도착 화면이 있어야 한다
  const rows = JSON.parse(readFileSync(path.join(ROOT, "config/admin-legacy-redirects.json"), "utf8")) as Array<{
    source: string;
    destination: string;
  }>;
  const hit = rows.find((r) => r.source === base);
  if (!hit || hit.destination.split("?")[0] === base) return false;
  return pageExistsForMenuPath(hit.destination);
}

describe("platform admin menu SSOT contract (CUT J)", () => {
  it("exposes CUT J top-level workspaces in order", () => {
    expect(adminMenu.map((w) => w.key)).toEqual([...WORKSPACE_KEYS]);
  });

  it("enforces one canonical path = one visible menu leaf", () => {
    const entries = collectAdminMenuPathEntries(adminMenu);
    const counts = new Map<string, string[]>();
    for (const e of entries) {
      const list = counts.get(e.path) ?? [];
      list.push(e.key);
      counts.set(e.path, list);
    }
    const dupes = [...counts.entries()].filter(([, keys]) => keys.length > 1);
    expect(dupes, JSON.stringify(dupes)).toEqual([]);
  });

  it("does not expose redirect-only paths as menu leaves", () => {
    const paths = new Set(collectAdminMenuPathEntries(adminMenu).map((e) => e.path));
    for (const redirectPath of REDIRECT_ONLY_PATHS) {
      expect(paths.has(redirectPath)).toBe(false);
    }
  });

  it("has a page for every menu path", () => {
    const missing: string[] = [];
    for (const e of collectAdminMenuPathEntries(adminMenu)) {
      if (!pageExistsForMenuPath(e.path)) missing.push(`${e.key}:${e.path}`);
    }
    expect(missing, missing.join("\n")).toEqual([]);
  });

  it("ads workspace owns every ad (광고 어드민 통합 2026-12-01 · 설계 v3 §4)", () => {
    const all = findAdminMenuByKey(adminMenu, "ads-console-all");
    expect(all?.path).toBe("/admin/advertising/ads");
    // 마무리 R1: `/admin/promoted-items` 는 next.config 가 광고 이력으로 넘기는 옛 주소라 강조 주소에서 뺌
    for (const p of ["/admin/feed-ads/", "/admin/delivery-ads/", "/admin/platform-popup/", "/admin/ptr-reveal-ads/"]) {
      expect(all?.matchPaths ?? [], p).toContain(p);
    }
    expect(findAdminMenuByKey(adminMenu, "promotion-popup")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "delivery-ads-control")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "ads-authority-placements")?.matchPaths).toContain(
      "/admin/delivery-ads/inventory#placement-map"
    );
    expect(adminMenu.some((w) => w.key === "ads")).toBe(true);
    // 어드민 감사 4단계: 「프로모션」 탭 삭제 (이벤트·앱 진입 → 광고·이벤트)
    expect(adminMenu.some((w) => w.key === "promotion")).toBe(false);
    expect(findAdminMenuByKey(adminMenu, "growth")).toBeUndefined();
  });

  it("B7: notification sound settings owned by notifications workspace", () => {
    expect(findAdminMenuByKey(adminMenu, "settings-notifications")?.path).toBe(
      "/admin/notifications/sounds"
    );
    const notifications = findAdminMenuByKey(adminMenu, "notifications");
    expect(notifications?.children?.some((c) => c.key === "settings-notifications")).toBe(true);
    // J-AMD-5: app-config section dissolved · 어드민 감사 4단계: 시스템 › 앱 설정(`system-section-app-settings`) 묶음
    expect(findAdminMenuByKey(adminMenu, "app-config")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "system-section-app-settings")?.children?.map((c) => c.key)).toContain("settings-general");
    const system = findAdminMenuByKey(adminMenu, "system");
    expect(system?.children?.some((c) => c.key === "settings-notifications")).toBe(false);
  });

  it("J-AMD-1: members workspace owns global reports; trade reports stay domain-scoped", () => {
    expect(findAdminMenuByKey(adminMenu, "common")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "system-members")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "members")).toBeTruthy();
    expect(findAdminMenuByKey(adminMenu, "global-reports")?.path).toBe("/admin/reports");
    expect(findAdminMenuByKey(adminMenu, "reports-logs")?.path).toBe("/admin/reports/log");
    expect(findAdminMenuByKey(adminMenu, "users")?.path).toBe("/admin/users");

    // J-AMD-4: 채팅 신고 큐 lives under messenger › 신고·제재.
    const reportSection = findAdminMenuByKey(adminMenu, "messenger-section-reports")?.children ?? [];
    expect(reportSection.some((c) => c.key === "chat-reported")).toBe(true);
    // 거래 Admin 설계 v2 §B-2: 거래 신고 큐 canonical = /admin/trade/reports (예전 /admin/reports?domain=trade 는 리다이렉트·matchPaths).
    expect(findAdminMenuByKey(adminMenu, "reports-posts")?.path).toBe("/admin/trade/reports");
  });

  it("Cut B + J: Trade keeps marketplace ops; ads-applications lives under ads", () => {
    // 거래 Admin 설계 v2 §B-2: 10 그룹 — 그룹 아래 leaf key 까지 수집한다.
    const tradeKeys = new Set<string>();
    const walk = (items: typeof adminMenu) => {
      for (const c of items) {
        tradeKeys.add(c.key);
        if (c.children?.length) walk(c.children);
      }
    };
    walk(findAdminMenuByKey(adminMenu, "trade")?.children ?? []);
    expect(tradeKeys.has("reports-posts")).toBe(true);
    expect(tradeKeys.has("reviews-trade")).toBe(true);
    expect(tradeKeys.has("chat-trade")).toBe(true);
    expect(tradeKeys.has("ads-applications")).toBe(false);
    // 광고 어드민 통합 (2026-12-01): 마켓 광고 = 전체 광고 거른 링크 하나 (상위노출 가격은 광고·배너 › 상품·가격)
    expect(tradeKeys.has("trade-promotions")).toBe(false);
    expect(tradeKeys.has("trade-ad-policies")).toBe(false);
    // 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 마켓 광고 별칭 삭제
    // 어드민 감사 6단계 (§9 결정 1 · 2026-12-03): 마켓 광고 = 범위판(공통 부품 + lockedDomain="trade", 주소 /admin/trade/ads) —
    // 별칭(전체 광고 거른 링크)이 아니라 서비스 단독 운영 화면이라 광고 설계 v4 「별칭 삭제」 고정을 바꿈
    expect(tradeKeys.has("trade-ads-ledger")).toBe(true);
    expect(tradeKeys.has("store-settlements-admin")).toBe(false);
    expect(findAdminMenuByKey(adminMenu, "ads-authority-products")?.matchPaths).toContain("/admin/trade-ad-policies");
  });

  it("Delivery workspace: domain ops without primary delivery-ads ownership", () => {
    const delivery = findAdminMenuByKey(adminMenu, "delivery");
    const topKeys = (delivery?.children ?? []).map((c) => c.key);
    // J-AMD-3 + 5-G: Overview → 매장 → 주문 → 배달 현장 → 수수료·정산 → 혜택 → 화면 구성 → 기록 → 설정
    expect(topKeys).toEqual([
      "delivery-dashboard",
      "delivery-section-stores",
      "delivery-orders",
      "delivery-section-field",
      // 재감사 v2 §7 D17: 매장 신뢰 (신고·후기·문의)
      "delivery-section-store-trust",
      // 어드민 감사 4단계 (§1-3): 광고·홍보 — 쿠폰·상품권·매장 노출 (← 프로모션)
      "delivery-section-ad-promo",
      "delivery-section-fees",
      // 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 「혜택·프로모션」(이벤트·광고 별칭만) 묶음 삭제
      "delivery-section-home-layout",
      "delivery-section-records",
      "delivery-section-settings",
    ]);
    expect(findAdminMenuByKey(adminMenu, "delivery-dashboard")?.path).toBe("/admin/delivery");
    expect(findAdminMenuByKey(adminMenu, "store-ads-section")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "stores-home-shelves")?.path).toBe(
      "/admin/stores-home-shelves"
    );
    expect(findAdminMenuByKey(adminMenu, "stores-browse-policy")?.path).toBe(
      "/admin/stores-category-policy"
    );
    // Primary leaf for delivery-ads is under ads workspace
    const opsKeys = new Set(
      collectAdminMenuPathEntries(delivery?.children ?? []).map((e) => e.key)
    );
    expect(opsKeys.has("store-ads-section")).toBe(false);
    expect(findAdminMenuByKey(adminMenu, "delivery-ads-control")).toBeUndefined();
  });

  it("Finance / Support / Notifications are top-level common workspaces", () => {
    // 광고 설계 v4 7-18 (2026-12-01): 포인트 충전 처리 = 광고·배너 › 충전 승인 한 곳 (재무 메뉴 중복 제거)
    expect(findAdminMenuByKey(adminMenu, "points-charge")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "ads-authority-charge-inquiry")?.path).toBe("/admin/advertising/charges");
    expect(findAdminMenuByKey(adminMenu, "store-finance-admin")?.path).toBe("/admin/finance");
    expect(findAdminMenuByKey(adminMenu, "cp-support-center")?.path).toBe("/admin/support");
    expect(findAdminMenuByKey(adminMenu, "cp-notification-engine")?.path).toBe(
      "/admin/notifications"
    );
    expect(findAdminMenuByKey(adminMenu, "system-prelaunch-reset")?.path).toBe(
      "/admin/system/data-reset"
    );
    // AST-002 store point charges not primary
    expect(findAdminMenuByKey(adminMenu, "store-point-charges-admin")).toBeUndefined();
    // platform-inquiries not primary
    const supportPaths = collectAdminMenuPathEntries(adminMenu)
      .filter((e) => e.path.includes("support") || e.path.includes("inquir"))
      .map((e) => e.path);
    expect(supportPaths).not.toContain("/admin/platform-inquiries");
  });
});
