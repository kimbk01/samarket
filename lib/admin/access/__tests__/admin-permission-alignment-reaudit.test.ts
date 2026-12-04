/**
 * 재감사 2026-10-30 §3·§4 권한 정렬 (Owner 승인 — G-01 · IA-04(K-2) · G-02 · G-03 · E-7 · G-15 · G-18).
 *
 * 원칙: 같은 업무 = 모든 진입점에서 같은 서버 권한 키. 작업마다 actor
 *   {운영자 기본 · 운영자+settings · 최고관리자}
 * 에 대해 메뉴 노출(filterAdminMenuByAccess) · 화면 작업(canActOnAdminRoute / resolveAdminRouteActionState) ·
 * API 가드(정적 소스)가 같은 키로 맞는지 확인한다.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { adminMenu, type AdminMenuItem } from "@/components/admin/admin-menu";
import { DEFAULT_PERMISSIONS_BY_ROLE } from "@/lib/admin-users/admin-permissions";
import {
  actorMeetsAdminRouteRequirement,
  advertisingWorkspaceFamilyActionRequirement,
  canAccessAdminRoute,
  canActOnAdminRoute,
  type AdminRouteAccessActor,
} from "@/lib/admin/access/admin-route-access";
import { filterAdminMenuByAccess, resolveAdminRouteActionState } from "@/lib/admin/access/admin-access-ui";

const ROOT = path.resolve(__dirname, "../../../..");

const OPERATOR: AdminRouteAccessActor = { role: "admin", permissions: [...DEFAULT_PERMISSIONS_BY_ROLE.operator] };
const OPERATOR_SETTINGS: AdminRouteAccessActor = {
  role: "admin",
  permissions: [...DEFAULT_PERMISSIONS_BY_ROLE.operator, "settings"],
};
const SUPER: AdminRouteAccessActor = { role: "super_admin", permissions: [...DEFAULT_PERMISSIONS_BY_ROLE.master] };
const BARE: AdminRouteAccessActor = { role: "admin", permissions: [] };

type Expect3 = readonly [operator: boolean, operatorSettings: boolean, superAdmin: boolean];
const ACTORS = [OPERATOR, OPERATOR_SETTINGS, SUPER] as const;

function expectMatrix(fn: (a: AdminRouteAccessActor) => boolean, expected: Expect3, label: string) {
  expect(ACTORS.map(fn), label).toEqual([...expected]);
}

function menuPaths(items: readonly AdminMenuItem[]): Set<string> {
  const out = new Set<string>();
  const walk = (xs: readonly AdminMenuItem[]) => {
    for (const x of xs) {
      if (x.path) out.add(x.path);
      if (x.children?.length) walk(x.children);
    }
  };
  walk(items);
  return out;
}
const ALL_MENU_PATHS = menuPaths(adminMenu);

/** 메뉴에 있는 화면이면 노출 = 열람 판정과 같아야 한다 (메뉴에 없으면 검사 생략). */
function expectMenuAgreesWithView(page: string) {
  if (!ALL_MENU_PATHS.has(page)) return;
  for (const a of [...ACTORS, BARE]) {
    expect(menuPaths(filterAdminMenuByAccess(adminMenu, a)).has(page), `menu ${page} ${a.role}`).toBe(
      canAccessAdminRoute(page, a)
    );
  }
}

function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

function source(route: string): string {
  return stripComments(readFileSync(path.join(ROOT, "app/api/admin", route), "utf8"));
}

/** `app/api/admin/<route>` 의 export 핸들러 본문 (주석 제거). */
function handler(route: string, method: string): string {
  const src = source(route);
  const start = src.search(new RegExp(`export (async )?function ${method}\\b`));
  if (start < 0) throw new Error(`${route}: no ${method}`);
  const rest = src.slice(start + 1);
  const next = rest.search(/\nexport /);
  return next < 0 ? rest : rest.slice(0, next);
}

/** 정보 공유 5단계 D7: 범위 권한 가드(`requireAdminPermissionInScope("키", 범위)`)도 같은 키 */
const permRe = (key: string) =>
  new RegExp(`(?:requireAdminPermission(?:InScope)?\\(|gateAdminActorPermission(?:InScope)?\\(\\w+,\\s*)"${key}"`);
const WEAK_GUARD = /requireAdminApiUser\(|isRouteAdmin\(/;

function expectHandlerKey(route: string, method: string, key: string) {
  const body = handler(route, method);
  expect(body, `${route} ${method}`).toMatch(permRe(key));
  expect(WEAK_GUARD.test(body), `${route} ${method} must not keep a weaker guard`).toBe(false);
}

describe("G-01 (P0) · IA-04 — 광고 워크스페이스 조치 = 계열별 키", () => {
  const route = "advertising-workspace/action/route.ts";

  it("배달 광고(보상 연장 포함)·사장님 팝업 신청 = business · 피드 배너·팝업 캠페인 = ads — 모든 조치 앞에서 강제", () => {
    const body = handler(route, "POST");
    const gateIdx = body.indexOf("const familyGate");
    expect(gateIdx).toBeGreaterThan(0);
    // 계열 가드는 내부 메모·보상 연장·각 계열 writer 보다 먼저
    expect(gateIdx).toBeLessThan(body.indexOf('action === "add_internal_memo"'));
    expect(gateIdx).toBeLessThan(body.indexOf("extend_compensation\") {"));
    // 계열 가드는 조치·내부 메모 조회가 같이 쓰는 공용 함수 하나 (광고 감사 A-9)
    expect(body.slice(gateIdx, gateIdx + 200)).toContain("requireAdvertisingWorkspaceFamilyGate(family");
    const gate = readFileSync(path.join(process.cwd(), "lib/admin/advertising-workspace/workspace-memo-gate.ts"), "utf8");
    expect(gate).toMatch(
      /family === "delivery_banner" \|\| family === "delivery_sponsored" \|\| family === "platform_popup_request"\) \{\s*return requireAdminPermission\("business"\)/
    );
    expect(gate).toMatch(/family === "feed_banner" \|\| family === "platform_popup_campaign"\) \{\s*return requireAdminPermission\("ads"\)/);
    expect(gate).not.toMatch(/delivery_[a-z]+"[^{]*\{\s*return requireAdminPermission\("ads"\)/);
    // 어드민 감사 9단계 재감사: 부르는 화면이 없는 API 삭제 (옛 광고 작업 내부 메모 조회)
  });

  it("같은 업무의 다른 진입점과 같은 키", () => {
    // 어드민 재감사 v2 §7 (2026-12-04): 호출처 0 route 삭제 — 배달 광고 actions·extend, 매장 팝업 신청 actions (조치는 광고 콘솔 공통 경로)
    expect(handler("delivery-ads/[campaignId]/route.ts", "PATCH")).toMatch(permRe("business"));
  });

  it("거래 홍보 = requireTradeAdmin (O-2) · 커뮤니티 홍보 = requireCommunityAdmin(promotion) 유지", () => {
    const body = handler(route, "POST");
    const trade = body.slice(body.indexOf('if (family === "boost_trade")'));
    expect(trade.slice(0, 400)).toContain("requireTradeAdmin()");
    const community = body.slice(body.indexOf('if (family === "boost_community")'));
    expect(community.slice(0, 500)).toContain('requireCommunityAdmin("promotion")');
  });

  it.each([
    ["delivery_banner", "business", [true, true, true]],
    ["delivery_sponsored", "business", [true, true, true]],
    ["platform_popup_request", "business", [true, true, true]],
    ["feed_banner", "ads", [true, true, true]],
    ["platform_popup_campaign", "ads", [true, true, true]],
  ] as const)("드로어 CTA %s = %s", (family, key, expected) => {
    const req = advertisingWorkspaceFamilyActionRequirement(family);
    expect(req).toEqual({ kind: "permission", key });
    expectMatrix((a) => actorMeetsAdminRouteRequirement(req, a), expected, family);
    expect(actorMeetsAdminRouteRequirement(req, BARE)).toBe(false);
    expect(actorMeetsAdminRouteRequirement(req, { role: "admin", permissions: [key] })).toBe(true);
  });

  it("드로어 CTA 거래·커뮤니티 홍보", () => {
    // 광고 SSOT §4 (2026-11-07): 상위노출 쓰기 = ads (도메인·공통 같은 키 — 예전 거래 Admin·커뮤니티 promotion)
    expect(advertisingWorkspaceFamilyActionRequirement("boost_trade")).toEqual({ kind: "permission", key: "ads" });
    expect(advertisingWorkspaceFamilyActionRequirement("boost_community")).toEqual({ kind: "permission", key: "ads" });
  });
});

describe("IA-04 (K-2) · G-18 — 광고·홍보 콘텐츠 쓰기 = ads", () => {
  it.each([
    ["feed-ads/route.ts", "POST"],
    ["feed-ads/[campaignId]/route.ts", "PATCH"],
    ["feed-ads/upload/route.ts", "POST"],
    ["ad-applications/[id]/route.ts", "PATCH"],
    ["platform-popup-campaigns/route.ts", "POST"],
    ["platform-popup-campaigns/[campaignId]/route.ts", "PATCH"],
    ["platform-popup-campaigns/[campaignId]/transition/route.ts", "POST"],
    ["platform-popup-campaigns/[campaignId]/creative/route.ts", "POST"],
    ["platform-popup-campaigns/[campaignId]/creative/route.ts", "DELETE"],
    ["platform-events/route.ts", "POST"],
    ["platform-events/upload-image/route.ts", "POST"],
    ["platform-events/[eventId]/route.ts", "PATCH"],
    ["platform-events/[eventId]/distribution/route.ts", "PUT"],
    ["banners/route.ts", "POST"],
    ["banners/[id]/route.ts", "PATCH"],
    ["banners/[id]/route.ts", "DELETE"],
    // 광고 SSOT §4 (2026-11-07): 인트로·시작 화면 쓰기 = ads (settings 에서 이동)
    ["launch-intro/route.ts", "PUT"],
    ["launch-intro/route.ts", "DELETE"],
    ["launch-intro/publish/route.ts", "POST"],
    ["launch-intro/state/route.ts", "POST"],
    ["launch-intro/upload/route.ts", "POST"],
  ])("%s %s", (route, method) => {
    expectHandlerKey(route, method, "ads");
  });

  // 플랫폼 감사 v3 §3-7 · 결정 2 (2026-12-02): OS 시작 화면·첫 진입 화면 한 화면 = settings 키 하나
  it.each([
    ["os-launch/route.ts", "PUT"],
    ["os-launch/logo/route.ts", "POST"],
  ])("%s %s = settings", (route, method) => {
    expectHandlerKey(route, method, "settings");
  });

  it("조회 GET 은 전원 그대로 (requireAdminApiUser)", () => {
    for (const r of ["feed-ads/route.ts", "platform-popup-campaigns/[campaignId]/route.ts", "platform-events/route.ts", "banners/route.ts"]) {
      expect(handler(r, "GET"), r).toContain("requireAdminApiUser(");
    }
  });

  it.each(["/admin/feed-ads/new", "/admin/feed-ads/abc/edit", "/admin/ad-applications/abc", "/admin/platform-popup", "/admin/platform-popup/abc", "/admin/platform-events/new", "/admin/my/banners", "/admin/my/banners/create", "/admin/platform-promotion/intro"])(
    "화면 %s — 열람 전원 · 작업 ads (운영자 기본에 ads 있음)",
    (page) => {
      expectMatrix((a) => canAccessAdminRoute(page, a), [true, true, true], `view ${page}`);
      expectMatrix((a) => canActOnAdminRoute(page, a), [true, true, true], `action ${page}`);
      expect(canAccessAdminRoute(page, BARE)).toBe(true);
      expect(canActOnAdminRoute(page, BARE)).toBe(false);
      expect(resolveAdminRouteActionState({ href: page, actor: BARE, actorLoading: false }).reason).toContain("광고/노출");
      expectMenuAgreesWithView(page);
    }
  );

  it("사장님 팝업 신청 처리 화면 = business (팝업 캠페인 ads 규칙보다 먼저)", () => {
    expect(canActOnAdminRoute("/admin/platform-popup/requests/abc", { role: "admin", permissions: ["ads"] })).toBe(false);
    expect(canActOnAdminRoute("/admin/platform-popup/requests/abc", { role: "admin", permissions: ["business"] })).toBe(true);
    expect(canActOnAdminRoute("/admin/platform-popup/abc", { role: "admin", permissions: ["business"] })).toBe(false);
  });

  // 플랫폼 감사 v3 §3-1 (Owner 「권장안대로 진행」 2026-12-02): 이벤트 Push 넘기기 요청 = 노출 설정 저장과 같은 ads 키.
  // 실제 발송은 여전히 알림 캠페인 send(manage 키)만 한다.
  it("이벤트 Push 넘기기 요청 = ads 키 (노출 설정 저장과 같음)", () => {
    expect(handler("platform-events/[eventId]/distribution/push/send/route.ts", "POST")).toMatch(permRe("ads"));
  });
});

describe("G-18 — 앱 공통 설정 쓰기 = settings (운영자 기본은 settings 없음 → 작업 불가)", () => {
  it.each([
    ["main-bottom-nav/route.ts", "PUT"],
    ["main-bottom-nav/route.ts", "DELETE"],
    ["app-business-info/route.ts", "POST"],
    ["app-business-info/[id]/route.ts", "PATCH"],
    ["startup-config/route.ts", "PUT"],
  ])("%s %s", (route, method) => {
    expectHandlerKey(route, method, "settings");
  });

  it.each([
    "/admin/menus/main-bottom-nav",
    "/admin/app/business",
    "/admin/app/business/create",
    "/admin/settings/startup-config",
  ])("화면 %s — 열람 전원 · 작업 settings", (page) => {
    expectMatrix((a) => canAccessAdminRoute(page, a), [true, true, true], `view ${page}`);
    expectMatrix((a) => canActOnAdminRoute(page, a), [false, true, true], `action ${page}`);
    expect(resolveAdminRouteActionState({ href: page, actor: OPERATOR, actorLoading: false }).reason).toContain("운영 설정");
    expectMenuAgreesWithView(page);
  });
});

describe("G-02 — 배달 주문 운영 조회 = business", () => {
  it.each([
    ["store-orders/ops/route.ts", "GET"],
    ["store-orders/ops/summary/route.ts", "GET"],
    ["store-orders/audit/route.ts", "GET"],
  ])("%s %s", (route, method) => {
    expectHandlerKey(route, method, "business");
  });

  it("화면·메뉴 = business (운영자 기본에 business 있음) · 상단 빠른 조회의 주문 검색도 같은 접근표 판정", () => {
    for (const page of ["/admin/stores/orders", "/admin/stores/orders/logs", "/admin/store-orders"]) {
      expectMatrix((a) => canAccessAdminRoute(page, a), [true, true, true], page);
      expect(canAccessAdminRoute(page, BARE)).toBe(false);
      expectMenuAgreesWithView(page);
    }
    const shell = readFileSync(path.join(ROOT, "components/admin/shell/AdminPlatformShell.tsx"), "utf8");
    expect(shell).toContain('canAccessAdminRoute("/admin/stores/orders", accessActor)');
  });
});

describe("G-03 — 거래 신고 처리 = 진입점과 무관하게 requireTradeAdmin (O-2)", () => {
  it("중앙 신고 센터 처리 · 거래 화면 처리 = 같은 가드 · 같은 처리 함수", () => {
    const central = handler("reports/[reportId]/action/route.ts", "POST");
    const trade = handler("trade/reports/[id]/route.ts", "POST");
    for (const body of [central, trade]) {
      expect(body).toContain("requireTradeAdmin()");
      expect(body).toContain("decideTradeReport(");
    }
  });

  it("중앙 목록·상세 `reports` 보유자는 항상 처리 가능 (reports ⊆ 거래 Admin)", () => {
    for (const a of [...ACTORS]) {
      if (canAccessAdminRoute("/admin/reports", a)) expect(canAccessAdminRoute("/admin/trade/reports", a)).toBe(true);
    }
  });
});

describe("E-7 — 고객지원 = support (GET 과 같은 키)", () => {
  it.each([
    ["support/cases/route.ts", "GET"],
    // 최종 감사 L12 (2026-11-28): POST 405 껍데기·summary(호출처 0) 삭제 — 남은 support 어드민 경로
    // 최종 점검 L11 (2026-11-28): support-control-plane(호출처 0) 삭제
    // 어드민 재감사 v2 §7 (2026-12-04): 호출처 0 route 삭제 — support/guidance
  ])("%s %s", (route, method) => {
    expectHandlerKey(route, method, "support");
  });
});

describe("어드민 감사 2단계 결정 2 (2026-12-03) — 마켓 회원 조회 = 거래 Admin(O-2), 계정 정지·해제 = users (G-15 대체)", () => {
  it.each([
    ["trade/members/route.ts", "GET"],
    ["trade/members/[id]/trade/route.ts", "GET"],
    ["trade/members/[id]/moderation/route.ts", "GET"],
  ])("%s %s = 거래 Admin 가드", (route, method) => {
    const body = handler(route, method);
    expect(body).toContain("requireTradeAdmin(");
    expect(body).not.toMatch(permRe("users"));
  });

  it.each([
    ["trade/members/[id]/moderation/route.ts", "POST"],
    ["users/[id]/trade/route.ts", "GET"],
    ["users/[id]/moderation/route.ts", "GET"],
  ])("%s %s = users (계정 단위 조치·중앙 회원 화면)", (route, method) => {
    const body = handler(route, method);
    expect(body).toMatch(permRe("users"));
    expect(body).not.toContain("requireTradeAdmin(");
  });

  it("화면·메뉴 = 거래 Admin(키 없는 관리자도 조회), 정지·해제 버튼 = users", () => {
    for (const page of ["/admin/trade/members", "/admin/trade/members/abc"]) {
      expectMatrix((a) => canAccessAdminRoute(page, a), [true, true, true], page);
      expect(canAccessAdminRoute(page, BARE)).toBe(true);
      expectMenuAgreesWithView(page);
    }
    // 커뮤니티 회원 조회는 커뮤니티 영역 키(read) 유지 — 도메인 한정 조회
    expect(handler("community/members/route.ts", "GET")).toContain('requireCommunityAdmin("read")');
  });
});

describe("병합 전 재감사 3 — 돈 처리(재무)는 정보 공유 범위 키로 열리지 않는다 (서버 requireAdminMoneyAction 과 같은 판정)", () => {
  it("정보 공유 화면 안 공통 부품이 돈 경로를 물어도 community 키만으로는 거부 · finance 는 허용", () => {
    const communityOnly = { role: "admin", permissions: ["community"] };
    const finance = { role: "admin", permissions: ["finance"] };
    expect(canActOnAdminRoute("/admin/finance/money-actions", communityOnly, "community")).toBe(false);
    expect(canActOnAdminRoute("/admin/finance/money-actions", finance, "community")).toBe(true);
  });
});
