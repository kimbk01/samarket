/**
 * 어드민 감사 6단계 — 마켓·배달 광고 범위 화면 (G11 · 설계 `admin-full-audit-2026-12-03.md` §3-6 G11 · §5-6 · §9 결정 1).
 * 정보 공유 범위판(`lockedDomain="community"`)과 같은 방식: 공통 부품에 `lockedDomain` 하나만 넘기고, 서버도 같은 범위로 거부한다.
 * 1) 범위 정의(주소·종류 묶음·자리·상품 탭) 2) 조치 범위 값·노출 위치 표 3) 원장 도메인 — 노출 위치가 TRADE 뿐이면 마켓,
 *    DELIVERY 뿐이면 배달 (DB 함수를 바꾸지 않고 웹에서 같은 규칙 · 예전/새 함수 둘 다 같은 결과) 4) 단건 조치 서버 거부
 * 5) 권한이 넓어지지 않음 6) 이벤트 범위 신호(마켓) 7) 화면 파일·메뉴·화면 권한 (구조 확인)
 */
import "@/lib/i18n/admin-catalog";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const dispatchMock = vi.fn();
vi.mock("@/lib/admin/ads-console/server/dispatch-ads-console-action", () => ({
  dispatchAdsConsoleAction: (...args: unknown[]) => dispatchMock(...args),
}));
vi.mock("server-only", () => ({}));

import {
  ADS_CONSOLE_LOCKED_DOMAIN_GROUPS,
  ADS_CONSOLE_LOCKED_PATHS,
  ADS_CONSOLE_LOCKED_PLACEMENT_DOMAIN,
  ADS_CONSOLE_LOCKED_PRODUCT_TABS,
  adsConsoleLockedHref,
  adsConsoleLockedNewHref,
} from "@/lib/admin/ads-console/domain-lock";
import {
  ADS_SCOPE_POPUP_SURFACES,
  adsConsoleRowOutOfScope,
  adsPopupSurfacesInScope,
  parseAdsConsoleActionScope,
} from "@/lib/admin/ads-console/action-scope";
import { adsConsoleDomainOfLedgerRow } from "@/lib/admin/ads-console/kinds";
import { adsConsoleRowFromLedger } from "@/lib/admin/ads-console/list-model";
import { ledgerDomainOrFilter } from "@/lib/admin/ads-console/server/load-ads-console";
import { scopedPermissionVerdict } from "@/lib/admin/access/admin-permission-scope";
import { canAccessAdminRoute, canActOnAdminRoute, resolveAdminRouteAccess } from "@/lib/admin/access/admin-route-access";
import { adminMenu } from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import { ADMIN_ACTION_QUEUE_REGISTRY } from "@/lib/admin/admin-action-queue-registry";
import { MESSAGES } from "@/lib/i18n/messages";

const root = process.cwd();
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

const ADMIN = "11111111-1111-4111-8111-111111111111";
const AD = "22222222-2222-4222-8222-222222222222";

beforeEach(async () => {
  dispatchMock.mockReset();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { NextResponse } = require("next/server") as typeof import("next/server");
  dispatchMock.mockImplementation(async () => NextResponse.json({ ok: true, status: "paused" }));
});

describe("범위 정의 — 마켓·배달", () => {
  it("주소: 마켓 = /admin/trade/ads·/admin/trade/events · 배달 = /admin/delivery/ads (이벤트 범위 없음)", () => {
    expect(ADS_CONSOLE_LOCKED_PATHS.trade).toEqual({
      list: "/admin/trade/ads",
      approvals: "/admin/trade/ads/approvals",
      placements: "/admin/trade/ads/placements",
      products: "/admin/trade/ads/products",
      newAd: "/admin/trade/ads/new",
      events: "/admin/trade/events",
      notifications: null,
    });
    expect(ADS_CONSOLE_LOCKED_PATHS.delivery).toEqual({
      list: "/admin/delivery/ads",
      approvals: "/admin/delivery/ads/approvals",
      placements: "/admin/delivery/ads/placements",
      products: "/admin/delivery/ads/products",
      newAd: "/admin/delivery/ads/new",
      events: null,
      notifications: null,
    });
    expect(adsConsoleLockedNewHref("trade")).toBe("/admin/trade/ads/new?domain=trade");
  });

  it("범위판 안 링크: 공통 광고 주소 → 범위 주소 · 범위 주소가 없는 이벤트·알림은 그대로", () => {
    expect(adsConsoleLockedHref("/admin/advertising/ads/feed_admin/x?edit=1", "trade")).toBe("/admin/trade/ads/feed_admin/x?edit=1");
    expect(adsConsoleLockedHref("/admin/platform-events/e1", "trade")).toBe("/admin/trade/events/e1");
    expect(adsConsoleLockedHref("/admin/platform-events/e1", "delivery")).toBe("/admin/platform-events/e1");
    expect(adsConsoleLockedHref("/admin/notifications/n1", "trade")).toBe("/admin/notifications/n1");
    expect(adsConsoleLockedHref("/admin/advertising/approvals", "delivery")).toBe("/admin/delivery/ads/approvals");
  });

  it("종류 묶음 · 자리 도메인 · 상품 탭", () => {
    expect(ADS_CONSOLE_LOCKED_DOMAIN_GROUPS.trade).toEqual(["promotion", "feed_banner", "popup", "ptr", "event_banner"]);
    expect(ADS_CONSOLE_LOCKED_DOMAIN_GROUPS.delivery).toEqual(["dipick_banner", "dipick_sponsored", "popup", "ptr"]);
    expect(ADS_CONSOLE_LOCKED_PLACEMENT_DOMAIN).toEqual({ community: "community", trade: "trade", delivery: "dipick" });
    expect(ADS_CONSOLE_LOCKED_PRODUCT_TABS).toEqual({ community: ["community"], trade: ["trade"], delivery: ["dipick", "popup"] });
  });
});

describe("조치 범위 값 · 범위별 노출 위치 표", () => {
  it("trade·delivery 를 범위로 받는다 (모르는 값 = 거부)", () => {
    expect(parseAdsConsoleActionScope("trade")).toEqual({ ok: true, scope: "trade" });
    expect(parseAdsConsoleActionScope("delivery")).toEqual({ ok: true, scope: "delivery" });
    expect(parseAdsConsoleActionScope("common")).toEqual({ ok: false });
  });

  it("노출 위치 표 — 비어 있지 않고 전부 그 범위 위치여야 범위 안", () => {
    expect(ADS_SCOPE_POPUP_SURFACES).toEqual({ community: ["COMMUNITY", "MOIM"], trade: ["TRADE"], delivery: ["DELIVERY"] });
    expect(adsPopupSurfacesInScope(["TRADE"], "trade")).toBe(true);
    expect(adsPopupSurfacesInScope(["TRADE", "GLOBAL"], "trade")).toBe(false);
    expect(adsPopupSurfacesInScope(["COMMUNITY"], "trade")).toBe(false);
    expect(adsPopupSurfacesInScope([], "trade")).toBe(false);
    expect(adsPopupSurfacesInScope(["DELIVERY"], "delivery")).toBe(true);
    expect(adsPopupSurfacesInScope(["DELIVERY", "DELIVERY_OWNER"], "delivery")).toBe(false);
    expect(adsPopupSurfacesInScope(["MOIM", "COMMUNITY"], "community")).toBe(true);
  });
});

describe("원장 도메인 — 노출 위치가 TRADE 뿐이면 마켓 · DELIVERY 뿐이면 배달 (예전·새 DB 함수 같은 결과)", () => {
  it("운영 팝업·당겨서 새로고침: platform + TRADE 만 → trade · DELIVERY 만 → delivery · 섞이면 공통", () => {
    expect(adsConsoleDomainOfLedgerRow({ ledger_domain: "platform", kind: "popup_admin", popup_surfaces: "TRADE" })).toBe("trade");
    expect(adsConsoleDomainOfLedgerRow({ ledger_domain: "platform", kind: "ptr", popup_surfaces: "DELIVERY" })).toBe("delivery");
    expect(adsConsoleDomainOfLedgerRow({ ledger_domain: "platform", kind: "popup_admin", popup_surfaces: "GLOBAL,TRADE" })).toBe("common");
    expect(adsConsoleDomainOfLedgerRow({ ledger_domain: "platform", kind: "event_hero", popup_surfaces: null })).toBe("common");
    // 이미 DB 가 trade 로 준 행(나중에 함수를 바꿔도) 그대로
    expect(adsConsoleDomainOfLedgerRow({ ledger_domain: "trade", kind: "popup_admin", popup_surfaces: "TRADE" })).toBe("trade");
    expect(adsConsoleDomainOfLedgerRow({ ledger_domain: "community", kind: "popup_admin", popup_surfaces: "COMMUNITY" })).toBe("community");
  });

  it("목록 행도 같은 규칙", () => {
    const row = adsConsoleRowFromLedger({
      kind: "popup_admin",
      source_id: AD,
      ledger_domain: "platform",
      popup_surfaces: "TRADE",
      status_tab: "live",
      advertiser_type: "operator",
      pay_currency: "NONE",
    });
    expect(row?.domain).toBe("trade");
  });

  it("DB 거름 — 범위 도메인 = 원장 도메인 + 단일 노출 위치 팝업, 공통 = 그 팝업을 뺀 platform·mypage", () => {
    expect(ledgerDomainOrFilter("community")).toBe("ledger_domain.eq.community");
    expect(ledgerDomainOrFilter("trade")).toBe(
      "ledger_domain.eq.trade,and(ledger_domain.eq.platform,kind.in.(popup_admin,ptr),popup_surfaces.eq.TRADE)"
    );
    expect(ledgerDomainOrFilter("delivery")).toBe(
      "ledger_domain.eq.delivery,and(ledger_domain.eq.platform,kind.in.(popup_admin,ptr),popup_surfaces.eq.DELIVERY)"
    );
    expect(ledgerDomainOrFilter("common")).toBe(
      "ledger_domain.eq.mypage,and(ledger_domain.eq.platform,or(kind.not.in.(popup_admin,ptr),popup_surfaces.not.in.(TRADE,DELIVERY)))"
    );
    expect(ledgerDomainOrFilter(null)).toBeNull();
  });
});

function fakeLedgerSb(row: Record<string, unknown>) {
  return {
    rpc() {
      const chain = { select: () => chain, limit: async () => ({ data: [row], error: null }) };
      return chain;
    },
  } as unknown as SupabaseClient;
}
const actionReq = () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { NextRequest } = require("next/server") as typeof import("next/server");
  return new NextRequest("http://localhost/api/admin/ads-console/action", { method: "POST" });
};
const ledgerRow = (over: Record<string, unknown>) => ({
  family: "popup_campaign",
  source_id: AD,
  kind: "popup_admin",
  ledger_domain: "platform",
  popup_surfaces: "GLOBAL",
  ops: "live",
  status_tab: "live",
  advertiser_type: "operator",
  pay_currency: "NONE",
  pay_status: "none",
  deleted: false,
  ...over,
});

describe("단건 조치 — 서버가 원장 행 도메인으로 범위 검사 (주소만 바꿔 다른 도메인 광고를 바꿀 수 없다)", () => {
  it("마켓 범위 + 정보 공유 광고 → 403 · 처리 함수 안 부름", async () => {
    const { runAdsConsoleAction } = await import("@/lib/admin/ads-console/server/run-ads-console-action");
    const res = await runAdsConsoleAction(actionReq(), {
      sb: fakeLedgerSb(ledgerRow({ ledger_domain: "community", popup_surfaces: "COMMUNITY" })),
      adminUserId: ADMIN,
      kind: "popup_admin",
      id: AD,
      action: "pause",
      payload: { reason: "x" },
      scope: "trade",
    });
    expect(res.status).toBe(403);
    expect(dispatchMock).not.toHaveBeenCalled();
  });

  it("마켓 범위 + TRADE 뿐인 운영 팝업(예전 함수 = platform) → 처리", async () => {
    const { runAdsConsoleAction } = await import("@/lib/admin/ads-console/server/run-ads-console-action");
    const res = await runAdsConsoleAction(actionReq(), {
      sb: fakeLedgerSb(ledgerRow({ popup_surfaces: "TRADE" })),
      adminUserId: ADMIN,
      kind: "popup_admin",
      id: AD,
      action: "pause",
      payload: { reason: "x" },
      scope: "trade",
    });
    expect(res.status).toBe(200);
    expect(dispatchMock).toHaveBeenCalledTimes(1);
  });

  it("배달 범위 + 마켓 피드 배너 → 403", async () => {
    const { runAdsConsoleAction } = await import("@/lib/admin/ads-console/server/run-ads-console-action");
    const res = await runAdsConsoleAction(actionReq(), {
      sb: fakeLedgerSb(ledgerRow({ family: "feed_campaign", kind: "feed_admin", ledger_domain: "trade", popup_surfaces: null })),
      adminUserId: ADMIN,
      kind: "feed_admin",
      id: AD,
      action: "pause",
      payload: { reason: "x" },
      scope: "delivery",
    });
    expect(res.status).toBe(403);
  });

  it("행 도메인 대조", () => {
    expect(adsConsoleRowOutOfScope({ domain: "trade" }, "trade")).toBe(false);
    expect(adsConsoleRowOutOfScope({ domain: "community" }, "trade")).toBe(true);
    expect(adsConsoleRowOutOfScope({ domain: "delivery" }, "delivery")).toBe(false);
  });
});

describe("권한이 넓어지지 않음 — 범위 화면도 기존 광고(ads) 키", () => {
  it("정보 공유 운영 키(community)는 마켓·배달 범위에서 아무것도 열지 않는다", () => {
    const communityOnly = { isSuperAdmin: false, permissions: ["community"] };
    expect(scopedPermissionVerdict(communityOnly, "ads", "community")).toBe("community_scope");
    expect(scopedPermissionVerdict(communityOnly, "ads", "trade")).toBeNull();
    expect(scopedPermissionVerdict(communityOnly, "ads", "delivery")).toBeNull();
    expect(scopedPermissionVerdict({ isSuperAdmin: false, permissions: ["ads"] }, "ads", "trade")).toBe("key");
  });

  it("화면: 조회 = 원본 공통 광고 화면과 같은 전원 · 쓰기 버튼 = 원본 판정(ads) · trade 키로 넓어지지 않음", () => {
    for (const p of ["/admin/trade/ads", "/admin/trade/ads/approvals", "/admin/trade/events", "/admin/delivery/ads/products"]) {
      expect(resolveAdminRouteAccess(p).matched).toBe(true);
      expect(resolveAdminRouteAccess(p).requirement).toEqual({ kind: "any_admin" });
    }
    const tradeOnly = { role: "admin", permissions: ["trade"] };
    expect(canAccessAdminRoute("/admin/trade/ads", tradeOnly)).toBe(true);
    // 범위판 안 쓰기 버튼은 원본 주소(`/admin/advertising/ads`)로 판정 — scope 가 trade 여도 ads 키가 없으면 불가
    expect(canActOnAdminRoute("/admin/advertising/ads", tradeOnly, "trade" as never)).toBe(false);
    expect(canActOnAdminRoute("/admin/advertising/ads", { role: "admin", permissions: ["community"] }, "trade" as never)).toBe(false);
    // 마켓 충전 신청 = 포인트 키 (원본 충전 승인과 같은 point)
    expect(resolveAdminRouteAccess("/admin/trade/point-charges").requirement).toEqual({ kind: "permission", key: "point" });
  });
});

describe("이벤트 범위 신호 — 마켓", () => {
  function eventSb(dist: Record<string, unknown>[], surfaces: Record<string, unknown>[] = []) {
    return {
      from(table: string) {
        const rows = table === "platform_promotion_distributions" ? dist : surfaces;
        const chain: Record<string, unknown> = {};
        for (const m of ["select", "eq", "in"]) chain[m] = () => chain;
        chain.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res);
        return chain;
      },
    } as unknown as SupabaseClient;
  }

  it("켜진 마켓 배너(기본 위치 TRADE_HOME) → 마켓 신호 · 정보 공유 배너 → 아님", async () => {
    const { platformEventStrictScopeSignal } = await import("@/lib/admin/ads-console/server/ads-scope-guard");
    expect(await platformEventStrictScopeSignal(eventSb([{ channel: "banner", enabled: true, config: {} }]), "e", "trade")).toBe(true);
    expect(
      await platformEventStrictScopeSignal(eventSb([{ channel: "banner", enabled: true, config: { domain: "community" } }]), "e", "trade")
    ).toBe(false);
    expect(await platformEventStrictScopeSignal(eventSb([{ channel: "banner", enabled: false, config: {} }]), "e", "trade")).toBe(false);
  });

  it("켜진 팝업의 노출 위치가 TRADE 뿐이면 마켓 신호 · GLOBAL 섞이면 아님", async () => {
    const { platformEventStrictScopeSignal } = await import("@/lib/admin/ads-console/server/ads-scope-guard");
    const pop = [{ channel: "popup", enabled: true, channel_ref_type: "platform_popup_campaign", channel_ref_id: "p1" }];
    expect(await platformEventStrictScopeSignal(eventSb(pop, [{ campaign_id: "p1", surface: "TRADE" }]), "e", "trade")).toBe(true);
    expect(
      await platformEventStrictScopeSignal(
        eventSb(pop, [
          { campaign_id: "p1", surface: "TRADE" },
          { campaign_id: "p1", surface: "GLOBAL" },
        ]),
        "e",
        "trade"
      )
    ).toBe(false);
  });
});

describe("화면 파일 — 공통 부품에 lockedDomain 하나만 (구조 확인)", () => {
  const cases: [string, string, string][] = [
    ["app/admin/trade/ads/page.tsx", "AdsConsoleListPage", "trade"],
    ["app/admin/trade/ads/approvals/page.tsx", "AdsConsoleApprovalsView", "trade"],
    ["app/admin/trade/ads/placements/page.tsx", "AdsConsolePlacementsView", "trade"],
    ["app/admin/trade/ads/products/page.tsx", "AdsConsoleProductsView", "trade"],
    ["app/admin/trade/ads/new/page.tsx", "AdsConsoleNewHub", "trade"],
    ["app/admin/trade/ads/[kind]/[id]/page.tsx", "AdsConsoleDetailPage", "trade"],
    ["app/admin/trade/events/page.tsx", "AdminPlatformEventsListClient", "trade"],
    ["app/admin/trade/events/new/page.tsx", "AdminPlatformEventEditorClient", "trade"],
    ["app/admin/trade/events/[eventId]/page.tsx", "AdminPlatformEventEditorClient", "trade"],
    ["app/admin/delivery/ads/page.tsx", "AdsConsoleListPage", "delivery"],
    ["app/admin/delivery/ads/approvals/page.tsx", "AdsConsoleApprovalsView", "delivery"],
    ["app/admin/delivery/ads/placements/page.tsx", "AdsConsolePlacementsView", "delivery"],
    ["app/admin/delivery/ads/products/page.tsx", "AdsConsoleProductsView", "delivery"],
    ["app/admin/delivery/ads/new/page.tsx", "AdsConsoleNewHub", "delivery"],
    ["app/admin/delivery/ads/[kind]/[id]/page.tsx", "AdsConsoleDetailPage", "delivery"],
  ];
  it.each(cases)("%s → %s lockedDomain=%s", (file, comp, domain) => {
    expect(existsSync(path.join(root, file))).toBe(true);
    const src = read(file);
    expect(src).toContain(`<${comp}`);
    expect(src).toContain(`lockedDomain="${domain}"`);
  });

  it("마켓 이벤트 수정 화면은 서버에서 마켓 범위 판정을 돌린다", () => {
    expect(read("app/admin/trade/events/[eventId]/page.tsx")).toContain('platformEventScopeVerdict(sb, id, "trade")');
  });

  it("마켓 충전 신청 = 넘기지 않고 같은 충전 부품을 마켓 범위로 (service_domain = trade)", () => {
    const src = read("app/admin/trade/point-charges/page.tsx");
    expect(src).not.toContain("adsConsoleLegacyRedirectHref");
    expect(read("components/admin/trade/point-charges/TradePointChargesScopePage.tsx")).toContain('serviceScope: "trade"');
  });
});

describe("메뉴 — 마켓 › 광고·홍보 · 마켓 › 포인트 › 충전 신청 · 배달·매장 › 광고·홍보 › 배달 광고", () => {
  const ko = MESSAGES.ko as Record<string, string>;
  const children = (key: string) => (findAdminMenuByKey(adminMenu, key)?.children ?? []).map((c) => [c.key, c.path]);

  it("마켓 광고·홍보 묶음 (회원 다음 · 포인트 앞)", () => {
    const sections = (findAdminMenuByKey(adminMenu, "trade")?.children ?? []).map((c) => c.key);
    expect(sections.indexOf("trade-section-promotion")).toBe(sections.indexOf("trade-section-members") + 1);
    expect(sections.indexOf("trade-section-points")).toBe(sections.indexOf("trade-section-promotion") + 1);
    expect(children("trade-section-promotion")).toEqual([
      ["trade-ads-ledger", "/admin/trade/ads"],
      ["trade-ads-approvals", "/admin/trade/ads/approvals"],
      ["trade-ads-placements", "/admin/trade/ads/placements"],
      ["trade-ads-products", "/admin/trade/ads/products"],
      ["trade-ads-new", "/admin/trade/ads/new"],
      ["trade-events", "/admin/trade/events"],
    ]);
    expect(ko[findAdminMenuByKey(adminMenu, "trade-section-promotion")!.titleKey!]).toBe("광고·홍보");
  });

  it("마켓 포인트 묶음에 충전 신청", () => {
    expect(children("trade-section-points")).toEqual([
      ["trade-points", "/admin/trade/points"],
      ["trade-point-charges", "/admin/trade/point-charges"],
    ]);
    expect(ko[findAdminMenuByKey(adminMenu, "trade-point-charges")!.titleKey!]).toBe("충전 신청");
  });

  it("배달·매장 광고·홍보 묶음 맨 앞에 배달 광고", () => {
    const keys = children("delivery-section-ad-promo").map(([k]) => k);
    expect(keys).toEqual([
      "delivery-ads-ledger",
      "delivery-ads-approvals",
      "delivery-ads-placements",
      "delivery-ads-products",
      "delivery-ads-new",
      "store-coupon-control-center",
      "gift-certificates",
      "store-promo-control",
    ]);
    expect(findAdminMenuByKey(adminMenu, "delivery-ads-ledger")?.path).toBe("/admin/delivery/ads");
    expect(ko[findAdminMenuByKey(adminMenu, "delivery-ads-ledger")!.titleKey!]).toBe("배달 광고");
  });

  it("배지 = 누르면 열리는 목록 — 새 범위 메뉴에 붙은 처리 대기 배지가 없다 (어느 처리 대기 숫자도 범위 목록 전체와 같지 않음)", () => {
    const scopeKeys = new Set([
      "trade-ads-ledger",
      "trade-ads-approvals",
      "trade-ads-placements",
      "trade-ads-products",
      "trade-ads-new",
      "trade-events",
      "trade-point-charges",
      "delivery-ads-ledger",
      "delivery-ads-approvals",
      "delivery-ads-placements",
      "delivery-ads-products",
      "delivery-ads-new",
    ]);
    const attached = ADMIN_ACTION_QUEUE_REGISTRY.flatMap((d) => d.sidebarMenuKeys.filter((k) => scopeKeys.has(k)).map((k) => `${d.key}→${k}`));
    expect(attached).toEqual([]);
  });
});

describe("6단계 재감사 — 마켓 충전 신청 범위판 강조", () => {
  it("주소로 바로 열어도 마켓 탭이 강조된다 (충전 승인 matchPaths 에서 뺌)", async () => {
    await import("@/lib/i18n/admin-catalog");
    const { resolveActiveWorkspace } = await import("@/lib/admin/admin-workspace-routing");
    expect(resolveActiveWorkspace("/admin/trade/point-charges", "master").id).toBe("trade");
    expect(resolveActiveWorkspace("/admin/trade/point-charges/abc", "master").id).toBe("trade");
  });
});
