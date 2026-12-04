import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { CUT_J_SYSTEM_V3_DELETED_ROUTES } from "@/lib/admin/admin-real-operation-cut-j-ia-separation-hard-lock";
import { describe, expect, it } from "vitest";
import { adminMenu, collectAdminMenuPathEntries } from "@/components/admin/admin-menu";
import {
  ADMIN_ROUTE_ACCESS_RULES,
  canAccessAdminRoute,
  canActOnAdminRoute,
  resolveAdminRouteAccess,
  type AdminRouteAccessActor,
  type AdminRouteRequirement,
} from "@/lib/admin/access/admin-route-access";

const ROOT = path.resolve(__dirname, "../../../..");

describe("admin route access — 메뉴 커버리지", () => {
  it("사이드바 메뉴 leaf 는 전부 표의 규칙에 걸린다 (fallthrough 없음)", () => {
    const unmatched = collectAdminMenuPathEntries(adminMenu)
      .filter((e) => !resolveAdminRouteAccess(e.path).matched)
      .map((e) => `${e.key} ${e.path}`);
    expect(unmatched).toEqual([]);
  });

  it("각 규칙은 앞 규칙에 가려지지 않는다 (자기 경로·하위 경로가 자기 규칙으로 해석)", () => {
    const shadowed: string[] = [];
    for (const rule of ADMIN_ROUTE_ACCESS_RULES) {
      const qs = rule.query ? `?${new URLSearchParams(rule.query as Record<string, string>).toString()}` : "";
      const probes = rule.exact ? [rule.path] : [rule.path, `${rule.path}/__probe`];
      if (!probes.some((p) => resolveAdminRouteAccess(`${p}${qs}`).rule === rule)) shadowed.push(rule.path + qs);
    }
    expect(shadowed).toEqual([]);
  });

  it("같은 경로·쿼리 규칙 중복 없음", () => {
    const keys = ADMIN_ROUTE_ACCESS_RULES.map((r) => `${r.path}|${r.exact ? 1 : 0}|${JSON.stringify(r.query ?? {})}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("표에 없는 경로 → matched=false + any_admin, 쿼리·해시·끝 슬래시 정리", () => {
    expect(resolveAdminRouteAccess("/admin/no-such-page")).toMatchObject({ matched: false, requirement: { kind: "any_admin" } });
    expect(resolveAdminRouteAccess("/admin/runtime-health/").requirement).toEqual({ kind: "super_admin" });
    expect(resolveAdminRouteAccess("/admin/users?x=1#y").requirement).toEqual({ kind: "permission", key: "users" });
    // 조각 경계 — /admin/users 규칙이 /admin/users-x 를 먹지 않는다 (감사 v3: ops-knowledge 예시 화면 삭제)
    expect(resolveAdminRouteAccess("/admin/users-x").rule?.path).not.toBe("/admin/users");
    // 하위 상세 경로는 접두사 규칙
    expect(resolveAdminRouteAccess("/admin/point-charges/abc").requirement).toEqual({ kind: "permission", key: "point" });
  });

  it("감사 v3 (2026-12-02): 내부 도구 세그먼트(SuperAdminOnlyPageGate layout)는 코드 삭제 — 남은 게이트 세그먼트 0", () => {
    const adminDir = path.join(ROOT, "app/admin");
    const gated = readdirSync(adminDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .filter((name) => {
        const layout = path.join(adminDir, name, "layout.tsx");
        return existsSync(layout) && readFileSync(layout, "utf8").includes("SuperAdminOnlyPageGate");
      });
    expect(gated).toEqual([]);
    for (const p of CUT_J_SYSTEM_V3_DELETED_ROUTES) {
      expect(existsSync(path.join(ROOT, "app", p, "page.tsx")), p).toBe(false);
    }
  });
});

/** 요구 권한 → API 가드 호출 문자열 (하나라도 있으면 일치). */
function guardCallsFor(req: AdminRouteRequirement): string[] {
  switch (req.kind) {
    case "any_admin":
      return ["requireAdminApiUser(", "isRouteAdmin(", "requireAdminApiActor("];
    case "super_admin":
      // 재감사 v2 §4-3: 읽기 가드 requireAdminReadFor = 부르는 화면의 권한표 줄과 같은 판정 (등록부 시험이 화면을 강제)
      return ["requireSuperAdmin(", "requireAdminReadFor("];
    case "permission":
      // 광고 SSOT §4 (2026-11-07): 상위노출 쓰기 = ads 키 전용 가드 `requireAdsWriteAdmin` (= requireAdminPermission("ads"))
      // 정보 공유 5단계 D7: 범위 권한 가드(`requireAdminPermissionInScope("키", 범위)`)도 같은 키
      // 재감사 v2 §4-8 공통 틀: requireAdminFirst 뒤 같은 키 판정(gateAdminActorPermission(InScope)(base, "키"))
      return req.key === "ads"
        ? [
            `requireAdminPermission("ads")`,
            `requireAdminPermissionInScope("ads"`,
            "requireAdsWriteAdmin",
            `gateAdminActorPermission(base, "ads")`,
            `gateAdminActorPermission(adminBase, "ads")`,
            `gateAdminActorPermissionInScope(base, "ads"`,
            `gateAdminActorPermissionInScope(adminBase, "ads"`,
          ]
        : [
            `gateAdminActorPermission(base, "${req.key}")`,
            `gateAdminActorPermission(adminBase, "${req.key}")`,
            `gateAdminActorPermissionInScope(base, "${req.key}"`,
            `gateAdminActorPermissionInScope(adminBase, "${req.key}"`,
            `requireAdminPermission("${req.key}")`,
            `requireAdminPermissionInScope("${req.key}"`,
            // 어드민 감사 2단계: requireAdminApiUser 뒤 키 하나만 더 보는 같은 가드
            `requireAdminPermissionForApiUser(admin, "${req.key}")`,
            // 재감사 v2 결정 1: 돈 처리 = 재무 키 단일 가드 (예전 point 보유자도 재무로 인정 — admin-permission-implication)
            ...(req.key === "finance" || req.key === "point"
              ? ["requireAdminMoneyAction(", "handleAdminUserPointsAdjust("]
              : []),
          ];
    case "any_permission":
      // 자리·순서 (광고 설계 v4): 화면 버튼 = 셋 중 하나 · API 는 표(자리)마다 그 키 하나로 막는다
      return [...req.keys.map((k) => `requireAdminPermission("${k}")`), `requireAnyAdminPermission(`];
    case "domain":
      if (req.guard === "trade") return ["requireTradeAdmin("];
      if (req.guard === "community") return [`requireCommunityAdmin("${req.area}")`];
      if (req.scope === "trade") return ["requireTradeChatAdmin("];
      if (req.scope === "store_order") return ['requireAnyAdminPermission(["chats", "business"])'];
      return ["requireChatAdmin("];
  }
}

function handlerSource(routeFile: string, method: string): string {
  const src = readFileSync(path.join(ROOT, "app/api/admin", routeFile), "utf8");
  const start = src.search(new RegExp(`export (async )?function ${method}\\b`));
  if (start < 0) throw new Error(`${routeFile}: no ${method}`);
  const rest = src.slice(start + 1);
  const next = rest.search(/\nexport /);
  return next < 0 ? rest : rest.slice(0, next);
}

/**
 * 계약: 대표 메뉴 화면이 처음 부르는 조회 API 의 가드가 표의 요구 권한과 같다.
 * (화면 → API 대응은 각 화면 컴포넌트의 fetch 경로에서 확인한 값)
 */
const VIEW_CONTRACT: { page: string; route: string; method?: string }[] = [
  { page: "/admin/users", route: "users/route.ts" },
  { page: "/admin/point-charges", route: "point-charges/route.ts" },
  { page: "/admin/points/ledger", route: "points/ledger/route.ts" },
  { page: "/admin/settings/auth", route: "auth-settings/route.ts" },
  { page: "/admin/system/data-reset", route: "system/data-reset/summary/route.ts" },
  { page: "/admin/trade/settings", route: "trade/settings/route.ts" },
  { page: "/admin/community/topics", route: "community/topics/route.ts" },
  { page: "/admin/community/members", route: "community/members/route.ts" },
  // 어드민 재감사 v2 §7 (2026-12-04): 호출처 0 route 삭제 — community-reports (화면은 서버에서 직접 읽음)
  { page: "/admin/chats/calls", route: "community-messenger/calls/route.ts" },
  { page: "/admin/chats?type=trade", route: "chats/trade-legacy/route.ts" },
  // 어드민 감사 9단계 L4: 옛 주문 채팅 목록 API 삭제 — /admin/order-chats 는 채팅방 목록으로 이동만 한다
  { page: "/admin/finance/transactions", route: "finance/transactions/route.ts" },
  { page: "/admin/stores", route: "stores/route.ts" },
  // 주문 액션 화면(`AdminOrderOpsScreen screen="exceptions"`)은 ops API 를 부른다 (옛 `store-orders/route.ts` GET 은 주문-7 로 삭제)
  { page: "/admin/store-orders", route: "store-orders/ops/route.ts" },
  // RS-04: 고객지원 = support 키 · 매장 신고 목록 = reports 키
  { page: "/admin/support", route: "support/cases/route.ts" },
  { page: "/admin/support/abc", route: "support/cases/[caseId]/route.ts" },
  { page: "/admin/community/support", route: "support/cases/route.ts" },
  { page: "/admin/community/appeals", route: "community/appeals/route.ts" },
  { page: "/admin/trade/support", route: "support/cases/route.ts" },
  { page: "/admin/store-reports", route: "store-reports/route.ts" },
  // F3 공통 화면
  { page: "/admin/staff", route: "staff/memberships/route.ts" },
  { page: "/admin/reports/log", route: "reports/sanction-ledger/route.ts" },
  { page: "/admin/users/phone-verification", route: "users/phone-verification/ops/route.ts" },
  { page: "/admin/audit-logs", route: "audit-logs/route.ts" },
  // G-02: 배달 주문 운영 조회 = business (store-orders 상세·내보내기와 같은 키)
  { page: "/admin/stores/orders", route: "store-orders/ops/route.ts" },
  { page: "/admin/stores/orders/logs", route: "store-orders/audit/route.ts" },
  // DIPICK 감사 v2 주문-4: 주문 고객 = 주문 목록과 같은 business 키
  { page: "/admin/stores/orders/buyers", route: "store-orders/buyers/route.ts" },
  // G-15: 거래 회원 조회 = 중앙 회원과 같은 users 키
  { page: "/admin/trade/members", route: "trade/members/route.ts" },
  { page: "/admin/trade/members/abc", route: "trade/members/[id]/trade/route.ts" },
  // 앱 진입 어드민 v3 §B 「한눈에 보기」 (조회 전용)
  { page: "/admin/platform-promotion/entry", route: "app-entry/overview/route.ts" },
];

/** 쓰기 작업 가드가 더 강한 화면 — `action` 이 실제 쓰기 API 가드와 같다. */
const ACTION_CONTRACT: { page: string; route: string; method: string }[] = [
  { page: "/admin/store-fee-policies", route: "store-fee-policies/route.ts", method: "POST" },
  // DIPICK 어드민 감사 v2 §9: 수수료 무료·감면 단독 화면 — 만들기·변경 = requireSuperAdmin
  { page: "/admin/store-fee-reliefs", route: "fee-reliefs/route.ts", method: "POST" },
  { page: "/admin/app/legal", route: "app-legal-documents/route.ts", method: "POST" },
  { page: "/admin/app/notices", route: "app-notices/route.ts", method: "POST" },
  // R9 — 쓰기 권한이 따로인 나머지 화면 (화면은 useAdminRouteAction 으로 쓰기 버튼 비활성)
  { page: "/admin/commerce-settings", route: "commerce-settings/route.ts", method: "PUT" },
  { page: "/admin/community/restrictions", route: "community/restrictions/route.ts", method: "POST" },
  // 정보 공유 어드민 4단계 C10 — 이의신청 판정 = 정보 공유 제재 키 (조회는 support)
  { page: "/admin/community/appeals", route: "community/appeals/[caseId]/decide/route.ts", method: "POST" },
  // 어드민 재감사 v2 §7 (2026-12-04): 호출처 0 route 삭제 — community-promotion-orders/[id]. 조치는 광고 콘솔 공통 경로(ads 키)
  { page: "/admin/community/promotions", route: "ads-console/action/route.ts", method: "POST" },
  { page: "/admin/community/points", route: "points/adjust/route.ts", method: "POST" },
  // R2 정렬 (Owner 승인 2026-10-30) — IA-06 의 feed-emergency·runtime-health·delivery-release-gate 는 화면 자체가 최고관리자라 action 없음
  { page: "/admin/notifications", route: "notification-campaigns/[campaignId]/send/route.ts", method: "POST" },
  // 어드민 감사 9단계 재감사: 옛 direct-popup·reorder-hero-banners API 삭제 — 지금 그 화면이 실제로 쓰는 쓰기 API
  { page: "/admin/advertising/direct/popup", route: "platform-popup-campaigns/route.ts", method: "POST" },
  { page: "/admin/advertising/placements", route: "feed-ads/lounge-slots/route.ts", method: "PATCH" },
  // 재감사 D-5 (Owner 「D-5 진행」 2026-11-03) — 활성 관리자 전원이 쓸 수 있던 광고 쓰기 3경로
  // 광고 어드민 통합 (2026-12-01): 광고 상세 조치 = ads (배달·매장 팝업은 처리기 안 business)
  { page: "/admin/advertising/ads", route: "ads-console/action/route.ts", method: "POST" },
  // 라운지 배너 자리 상한 저장 (2026-11-30)
  // 광고 설계 v4 (2026-12-01): 옛 라운지 배너 자리 주소는 자리·순서로 넘김 — 상한 저장(feed-ads/lounge-slots PATCH = ads)은 자리·순서 화면 작업
  { page: "/admin/platform-event-owner-requests", route: "platform-event-owner-requests/[requestId]/actions/route.ts", method: "POST" },
  // 재감사 S-2 (H-4) — 화면 버튼이 권한을 보지 않던 쓰기 4경로
  { page: "/admin/ptr-reveal-ads", route: "platform-popup-campaigns/route.ts", method: "POST" },
  { page: "/admin/feed-ad-products", route: "feed-ad-products/route.ts", method: "PATCH" },
  { page: "/admin/feed-ad-requests", route: "feed-ad-requests/[id]/route.ts", method: "PATCH" },
  { page: "/admin/platform-promotion/banners", route: "platform-events/[eventId]/distribution/route.ts", method: "PUT" },
  { page: "/admin/trade/points", route: "trade/points/adjust/route.ts", method: "POST" },
  // 어드민 재감사 v2 §4-5 (2026-12-04) — 메신저 연락처 동기화 설정 저장·복구 = 최고관리자 (화면은 운영자도 열람)
  { page: "/admin/messenger/contacts", route: "messenger/contacts-settings/route.ts", method: "PUT" },
  { page: "/admin/messenger/contacts", route: "messenger/contacts-recover/route.ts", method: "POST" },
  // 광고 SSOT §4 (2026-11-07) — 거래 상위노출 쓰기 = ads (조회는 거래 가드)
  // 어드민 재감사 v2 §7 (2026-12-04): 호출처 0 route 삭제 — trade/promotions/[id]. 조치는 광고 콘솔 공통 경로(ads 키)
  { page: "/admin/trade/promotions", route: "ads-console/action/route.ts", method: "POST" },
  // 어드민 감사 9단계 L2: 앱이 읽지 않던 홈 피드·맞춤 피드·노출 점수 화면·API 삭제 (결정 3)
  { page: "/admin/stores", route: "stores/[id]/route.ts", method: "PATCH" },
  { page: "/admin/business", route: "stores/[id]/route.ts", method: "PATCH" },
  // 어드민 재감사 v2 §7 (2026-12-04): 호출처 0 route 삭제 — delivery-ads/[campaignId]/actions. 남은 쓰기 = 상세 PATCH(business)
  { page: "/admin/delivery-ads", route: "delivery-ads/[campaignId]/route.ts", method: "PATCH" },
  // G-18 (Owner 승인 2026-10-30) — 앱 공통 설정 쓰기 = settings · 인트로는 광고 SSOT §4 (2026-11-07) 로 ads · OS 시작 화면은 플랫폼 감사 v3 결정 2 로 settings
  { page: "/admin/settings/startup-config", route: "startup-config/route.ts", method: "PUT" },
  { page: "/admin/platform-promotion/os-start", route: "os-launch/route.ts", method: "PUT" },
  { page: "/admin/platform-promotion/intro", route: "launch-intro/route.ts", method: "PUT" },
  { page: "/admin/menus/main-bottom-nav", route: "main-bottom-nav/route.ts", method: "PUT" },
  { page: "/admin/menus/main-bottom-nav", route: "main-bottom-nav/prune-orphan-market/route.ts", method: "POST" },
  // 플랫폼 감사 v3 §3-3 (2026-12-02): 쿠폰 운영 발행·승인·반려·일시중지·재개·회수 = business
  { page: "/admin/store-coupon-control", route: "store-coupons/route.ts", method: "POST" },
  { page: "/admin/store-coupon-control", route: "store-coupons/route.ts", method: "PATCH" },
  // 플랫폼 감사 v3 §3-5 (2026-12-02): 기획 프로모션 등록·수정·노출 중지 = business
  { page: "/admin/store-discovery", route: "store-discovery/campaigns/route.ts", method: "POST" },
  { page: "/admin/store-discovery", route: "store-discovery/campaigns/route.ts", method: "PATCH" },
  // 홈 구성 (Owner 「구현 시작」 2026-11-09)
  { page: "/admin/menus/home-layout", route: "home-layout/route.ts", method: "PUT" },
  { page: "/admin/app/business", route: "app-business-info/route.ts", method: "POST" },
  // IA-04 (K-2) · G-18 — 광고·홍보 콘텐츠 쓰기 = ads (사장님 팝업 신청 처리는 business)
  { page: "/admin/feed-ads", route: "feed-ads/route.ts", method: "POST" },
  { page: "/admin/ad-applications", route: "ad-applications/[id]/route.ts", method: "PATCH" },
  { page: "/admin/platform-popup", route: "platform-popup-campaigns/route.ts", method: "POST" },
  // 어드민 재감사 v2 §7 (2026-12-04): 호출처 0 route 삭제 — platform-popup-requests/[requestId]/actions (아래 ACTION_WITHOUT_ROUTE)
  { page: "/admin/platform-events", route: "platform-events/route.ts", method: "POST" },
  { page: "/admin/my/banners", route: "banners/route.ts", method: "POST" },
  // DIPICK 최종 감사 P-2 (2026-12-02) — 처리 버튼 = business (보기는 활성 관리자)
  { page: "/admin/delivery-alerts", route: "delivery-operation-alerts/events/[eventId]/route.ts", method: "PATCH" },
  { page: "/admin/delivery-alerts", route: "delivery-operation-alerts/sync/route.ts", method: "POST" },
  { page: "/admin/delivery-riders", route: "delivery-riders/[riderId]/route.ts", method: "PATCH" },
  { page: "/admin/delivery-auto-actions", route: "delivery-auto-actions/[actionId]/approve/route.ts", method: "POST" },
  { page: "/admin/ops-console", route: "delivery-operations/recovery/route.ts", method: "POST" },
  { page: "/admin/ops-console", route: "store-orders/[orderId]/delivery/route.ts", method: "PATCH" },
  { page: "/admin/delivery-distance", route: "delivery/settings/route.ts", method: "PUT" },
  { page: "/admin/delivery-menus", route: "stores/delivery-menus/route.ts", method: "POST" },
  { page: "/admin/store-products", route: "store-products/[productId]/route.ts", method: "PATCH" },
  { page: "/admin/store-reviews", route: "store-reviews/[reviewId]/route.ts", method: "PATCH" },
  { page: "/admin/stores-home-shelves", route: "stores-home-shelves/route.ts", method: "PUT" },
  { page: "/admin/stores-category-policy", route: "stores-category-policy/route.ts", method: "PUT" },
  // 어드민 감사 2단계 (2026-12-03) — 저장 = settings (PM6·PM9) · 캐시 충전 승인 = finance (PM1) · 마켓 회원 정지·해제 = users (결정 2) · 수동 지급 = 최고관리자 (PM14)
  { page: "/admin/settings", route: "app-settings/route.ts", method: "PUT" },
  { page: "/admin/app/meta", route: "app-meta/route.ts", method: "PUT" },
  { page: "/admin/delivery-ads/cash-charges", route: "business-cash-charges/route.ts", method: "POST" },
  { page: "/admin/trade/members", route: "trade/members/[id]/moderation/route.ts", method: "POST" },
  { page: "/admin/point-executions", route: "point-executions/reward/route.ts", method: "POST" },
];

/**
 * 쓰기 규칙은 있으나 그 주소의 쓰기 route 가 없는 화면 (사유 필수 · 늘리지 않는다).
 * 매장 팝업 신청(2026-12-04 재확인 — 아직 필요): 옛 화면은 이동 전용이지만 이 규칙은 광고 쓰기 판정이 쓴다
 * (`use-ads-console-write-guard.ts` popup_owner → 이 주소의 action). 실제 쓰기는 `ads-console/action` → 계열 처리기에서
 * 종류별 키(`adsConsoleSanctionPermissionKey("popup_owner")` = business)로 판정 — route 본문 고정 문자열 계약으로 못 적어
 * 아래 「매장 팝업 신청 쓰기 키」 시험이 두 값이 같은지 직접 본다.
 */
const ACTION_WITHOUT_ROUTE: Readonly<Record<string, string>> = {
  "/admin/platform-popup/requests": "광고 쓰기 판정 키 · 쓰기는 광고 콘솔 공통 경로(계열 키 business) — 아래 시험이 대조",
};

/**
 * IA-06 최고관리자 메뉴 화면의 쓰기 API — 화면 자체가 super_admin 이라 action 이 없어 ACTION_CONTRACT 에서 빠졌던 3행 복구
 * (재감사 2026-10-30 §4 「테스트 축소」). 화면 요구 권한 = super_admin 이고 쓰기 API 도 requireSuperAdmin 이어야 한다.
 */
const SUPER_ADMIN_SCREEN_WRITE_CONTRACT: { page: string; route: string; method: string }[] = [
  // 감사 v3 6-2: 시스템 상태는 조회만 (운영 스위치 저장 PATCH 삭제) — 조회도 최고관리자만
  { page: "/admin/runtime-health", route: "runtime-health/route.ts", method: "GET" },
  { page: "/admin/delivery-release-gate", route: "delivery-release-gate/route.ts", method: "PATCH" },
];

describe("admin route access — API 가드 계약", () => {
  it.each(VIEW_CONTRACT)("$page 조회 = $route GET 가드", ({ page, route, method = "GET" }) => {
    const { requirement, matched } = resolveAdminRouteAccess(page);
    expect(matched).toBe(true);
    const body = handlerSource(route, method);
    const calls = guardCallsFor(requirement);
    expect(calls.some((c) => body.includes(c)), `${route} ${method} should call one of ${calls.join(" | ")}`).toBe(true);
  });

  it.each(ACTION_CONTRACT)("$page 작업 = $route $method 가드", ({ page, route, method }) => {
    const { actionRequirement, requirement } = resolveAdminRouteAccess(page);
    expect(actionRequirement).not.toEqual(requirement);
    const body = handlerSource(route, method);
    const calls = guardCallsFor(actionRequirement);
    expect(calls.some((c) => body.includes(c)), `${route} ${method} should call one of ${calls.join(" | ")}`).toBe(true);
  });

  it.each(SUPER_ADMIN_SCREEN_WRITE_CONTRACT)(
    "$page (최고관리자 화면) 쓰기 = $route $method requireSuperAdmin",
    ({ page, route, method }) => {
      const { requirement, actionRequirement } = resolveAdminRouteAccess(page);
      expect(requirement).toEqual({ kind: "super_admin" });
      expect(actionRequirement).toEqual({ kind: "super_admin" });
      const body = handlerSource(route, method);
      expect(body.includes("requireSuperAdmin("), `${route} ${method} should call requireSuperAdmin(`).toBe(true);
      expect(/requireAdminApiUser\(|isRouteAdmin\(/.test(body), `${route} ${method} must not use a weaker guard`).toBe(false);
    }
  );

  it("매장 팝업 신청 쓰기 키 = 광고 콘솔 계열 처리 키 (ACTION_WITHOUT_ROUTE 예외의 근거)", async () => {
    const { adsConsoleSanctionPermissionKey } = await import("@/lib/admin/ads-console/server/dispatch-ads-console-action");
    expect(resolveAdminRouteAccess("/admin/platform-popup/requests").actionRequirement).toEqual({
      kind: "permission",
      key: adsConsoleSanctionPermissionKey("popup_owner"),
    });
    expect(readFileSync(path.join(ROOT, "components/admin/ads-console/use-ads-console-write-guard.ts"), "utf8")).toContain(
      'useAdminRouteAction("/admin/platform-popup/requests")'
    );
  });

  it("쓰기 권한(action)이 따로인 규칙은 전부 작업 계약 표에 있다", () => {
    const withAction = ADMIN_ROUTE_ACCESS_RULES.filter((r) => r.action).map((r) => r.path).sort();
    expect([...new Set([...ACTION_CONTRACT.map((c) => c.page), ...Object.keys(ACTION_WITHOUT_ROUTE)])].sort()).toEqual(withAction);
    expect(Object.keys(ACTION_WITHOUT_ROUTE).length).toBeLessThanOrEqual(1);
  });

  it("쓰기 권한이 따로인 화면은 useAdminRouteAction 으로 쓰기 버튼을 막는다 (화면 폐포 안에 호출)", () => {
    /** 하위 page.tsx 전부 (허브 page 가 redirect 만 하는 경우 — 예: /admin/delivery-ads → 상세·관리 화면) */
    const descendantPages = (dir: string): string[] => {
      const out: string[] = [];
      if (!existsSync(dir)) return out;
      for (const d of readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, d.name);
        if (d.isDirectory()) out.push(...descendantPages(f));
        else if (d.name === "page.tsx") out.push(f);
      }
      return out;
    };
    /** 이동 대상 page — 정적 경로가 없으면 같은 폴더의 동적 세그먼트(`[kind]`) page (광고 등록 `/new/popup` → `/new/[kind]`) */
    const redirectTargetPage = (target: string): string => {
      const direct = path.join(ROOT, "app", target, "page.tsx");
      if (existsSync(direct)) return direct;
      const parent = path.join(ROOT, "app", path.dirname(target));
      const dyn = existsSync(parent) ? readdirSync(parent).find((n) => /^\[[^\]]+\]$/.test(n)) : undefined;
      return dyn ? path.join(parent, dyn, "page.tsx") : direct;
    };
    // 어드민 감사 9단계 L6: 이동만 하던 page.tsx 는 next.config 이동 표(config/admin-legacy-redirects.json)로 옮겼다
    const configRedirects = new Map(
      (JSON.parse(readFileSync(path.join(ROOT, "config/admin-legacy-redirects.json"), "utf8")) as Array<{
        source: string;
        destination: string;
      }>).map((r) => [r.source, r.destination.split(/[?#]/)[0]!])
    );
    for (const rule of ADMIN_ROUTE_ACCESS_RULES.filter((r) => r.action)) {
      const page = path.join(ROOT, "app", rule.path, "page.tsx");
      const configTarget = !existsSync(page) ? configRedirects.get(rule.path) : undefined;
      const redirectOnly = Boolean(configTarget) || (existsSync(page) && /\bredirect\(/.test(readFileSync(page, "utf8")));
      const seen = new Set<string>();
      // 재감사 D-5: 목록 화면에는 쓰기가 없고 상세(하위 page)에서만 쓰는 경우(사장님 이벤트 신청 심사)도 본다
      // 앱 진입 어드민 v3 (2026-11-17): 옛 화면을 다른 화면으로 합친 경우(이동 전용 page) — 이동한 화면의 폐포에서 찾는다
      const redirectTarget = configTarget
        ? configTarget
        : redirectOnly
          ? /\bredirect\(\s*"(\/admin\/[^"?#]+)"/.exec(readFileSync(page, "utf8"))?.[1]
          : undefined;
      // 광고 어드민 통합 (2026-12-01): 옛 광고 목록 주소는 `adsConsoleLegacyRedirectHref` 로 새 화면에 넘긴다 → 그 대상과 하위 화면(상세)에서 찾는다
      const consoleTarget =
        redirectOnly && !redirectTarget && existsSync(page) && /adsConsoleLegacyRedirectHref\(/.test(readFileSync(page, "utf8"))
          ? adsConsoleLegacyRedirectHref(rule.path as Parameters<typeof adsConsoleLegacyRedirectHref>[0], {}).split("?")[0]
          : undefined;
      // 광고 설계 v4 7-19 (2026-12-01): 종류별 옛 편집 화면(하위 page)은 광고 상세로 넘긴다 → 광고 상세 화면 폐포에서도 찾는다
      const legacyEditToConsole = descendantPages(path.join(ROOT, "app", rule.path)).some((f) =>
        /adsConsoleLegacyEditRedirectHref\(/.test(readFileSync(f, "utf8"))
      )
        ? [path.join(ROOT, "app/admin/advertising/ads/[kind]/[id]/page.tsx")]
        : [];
      // 광고 설계 v4 6-5: 옛 등록 주소(`/new/<종류>`)는 한 번 더 넘겨 자리 먼저 등록 폼(`/admin/advertising/new`)으로 간다
      const consoleNewForm =
        (redirectTarget ?? "").startsWith("/admin/advertising/new/") ? [path.join(ROOT, "app/admin/advertising/new/page.tsx")] : [];
      const stack = redirectOnly
        ? [
            ...legacyEditToConsole,
            ...consoleNewForm,
            ...descendantPages(path.join(ROOT, "app", rule.path)),
            ...(redirectTarget ? [redirectTargetPage(redirectTarget)] : []),
            ...(consoleTarget
              ? [redirectTargetPage(consoleTarget), ...descendantPages(path.join(ROOT, "app", consoleTarget))]
              : []),
          ]
        : [page, ...descendantPages(path.join(ROOT, "app", rule.path)), ...legacyEditToConsole];
      let found = false;
      while (stack.length && !found) {
        const f = stack.pop()!;
        if (seen.has(f) || !existsSync(f)) continue;
        seen.add(f);
        const src = readFileSync(f, "utf8");
        // 재감사 S-2: 쓰기 함수 앞 권한 확인(`useAdminWriteGuard`)도 같은 접근표 판정이다
        if (new RegExp(`(?:useAdminRouteAction|useAdminWriteGuard)\\(\\s*"${rule.path}"`).test(src)) found = true;
        // 광고 설계 v4 7-19: 옛 편집 화면이 광고 상세로 넘어간 규칙은 광고 상세의 종류별 쓰기 확인(`useAdsConsoleWriteGuard`)이 같은 일을 한다
        // 광고 설계 v4 7-19: 옛 광고 화면이 광고·배너 새 화면(상세·등록)으로 넘어간 규칙은 그 화면의 종류별 쓰기 확인
        // (`useAdsConsoleWriteGuard` — 매장 종류 business 확인은 작업자 A)이 같은 일을 한다
        const toConsole =
          legacyEditToConsole.length > 0 ||
          (redirectTarget ?? "").startsWith("/admin/advertising/") ||
          // 정보 공유 단독 운영 설계 v2 §5-1 (2026-12-02): 정보 공유 › 광고 (공통) 범위판 = 같은 광고 부품(`lockedDomain`) — 같은 종류별 쓰기 확인
          (redirectTarget ?? "") === "/admin/community/ads" ||
          (consoleTarget ?? "").startsWith("/admin/advertising/");
        if (toConsole && /useAdsConsoleWriteGuard\(/.test(src)) found = true;
        for (const m of src.matchAll(/from\s+"(@\/components\/admin\/[^"]+|@\/app\/admin\/[^"]+|\.{1,2}\/[^"]+)"/g)) {
          const spec = m[1];
          const base = spec.startsWith("@/") ? path.join(ROOT, spec.slice(2)) : path.join(path.dirname(f), spec);
          for (const ext of [".tsx", ".ts", "/index.tsx", "/index.ts"]) if (existsSync(base + ext)) stack.push(base + ext);
        }
      }
      expect(found, rule.path).toBe(true);
    }
  });

});

describe("canAccessAdminRoute / canActOnAdminRoute", () => {
  const superAdmin: AdminRouteAccessActor = { role: "super_admin", permissions: [] };
  const operator: AdminRouteAccessActor = {
    role: "admin",
    permissions: ["users", "boards", "reports", "ads", "business", "chats", "products"],
  };
  const bare: AdminRouteAccessActor = { role: "admin", permissions: [] };
  const member: AdminRouteAccessActor = { role: "member", permissions: ["users", "point"] };

  it("F3 관리자 계정·권한 = 최고관리자 전용, 제재 기록 = 회원 키(users) · 휴대폰 인증 = settings 키", () => {
    expect(resolveAdminRouteAccess("/admin/staff").requirement).toEqual({ kind: "super_admin" });
    expect(canAccessAdminRoute("/admin/staff", superAdmin)).toBe(true);
    expect(canAccessAdminRoute("/admin/staff", operator)).toBe(false);
    expect(canAccessAdminRoute("/admin/staff", bare)).toBe(false);
    expect(resolveAdminRouteAccess("/admin/reports/log").requirement).toEqual({ kind: "permission", key: "users" });
    expect(canAccessAdminRoute("/admin/reports/log", operator)).toBe(true);
    expect(canAccessAdminRoute("/admin/reports/log", { role: "admin", permissions: ["reports"] })).toBe(false);
    expect(canAccessAdminRoute("/admin/reports/log", bare)).toBe(false);
    expect(resolveAdminRouteAccess("/admin/users/phone-verification").requirement).toEqual({ kind: "permission", key: "settings" });
    expect(canAccessAdminRoute("/admin/users/phone-verification", { role: "admin", permissions: ["users"] })).toBe(false);
    expect(canAccessAdminRoute("/admin/users/phone-verification", { role: "admin", permissions: ["settings"] })).toBe(true);
  });

  it("정지된 운영자 — 서버 가드와 같이 거래·거래 채팅·커뮤니티 홍보 조치 불가 (열람 키 화면은 그대로) · 최고관리자 예외", () => {
    const suspended: AdminRouteAccessActor = { role: "admin", permissions: ["ads", "boards"], accountSuspended: true };
    expect(canAccessAdminRoute("/admin/trade/posts", suspended)).toBe(false);
    expect(canAccessAdminRoute("/admin/chats?type=trade", suspended)).toBe(false);
    expect(canAccessAdminRoute("/admin/community/promotions", suspended)).toBe(true);
    expect(canActOnAdminRoute("/admin/community/promotions", suspended)).toBe(false);
    expect(canActOnAdminRoute("/admin/community/promotions", { ...suspended, accountSuspended: false })).toBe(true);
    expect(canAccessAdminRoute("/admin/community/posts", suspended)).toBe(true);
    const superSuspendedFlag: AdminRouteAccessActor = { role: "super_admin", permissions: [], accountSuspended: true };
    expect(canActOnAdminRoute("/admin/community/promotions", superSuspendedFlag)).toBe(true);
    // 서버 가드도 같은 규칙을 가진다
    for (const f of [
      "lib/admin/trade-admin/trade-admin-guards.ts",
      "lib/admin/chat-admin/chat-admin-guards.ts",
      "lib/admin/community-admin/community-admin-guards.ts",
    ]) {
      expect(readFileSync(path.join(ROOT, f), "utf8"), f).toContain("isSuspendedMemberAccount(");
    }
  });

  it("관리자가 아니면 전부 거부", () => {
    expect(canAccessAdminRoute("/admin", member)).toBe(false);
    expect(canAccessAdminRoute("/admin/users", member)).toBe(false);
  });

  it("super_admin — 최고관리자 화면 접근", () => {
    expect(canAccessAdminRoute("/admin/runtime-health", superAdmin)).toBe(true);
    expect(canAccessAdminRoute("/admin/point-charges", superAdmin)).toBe(true);
  });

  it("운영자 — 기본 키 화면은 열리고 point·settings·super 화면은 막힘", () => {
    expect(canAccessAdminRoute("/admin/users", operator)).toBe(true);
    expect(canAccessAdminRoute("/admin/finance", operator)).toBe(true);
    expect(canAccessAdminRoute("/admin/community/posts", operator)).toBe(true);
    expect(canAccessAdminRoute("/admin/chats/general", operator)).toBe(true);
    expect(canAccessAdminRoute("/admin/point-charges", operator)).toBe(false);
    expect(canAccessAdminRoute("/admin/community/point-charges", operator)).toBe(false);
    expect(canAccessAdminRoute("/admin/settings/auth", operator)).toBe(false);
    expect(canAccessAdminRoute("/admin/settings", operator)).toBe(true);
    expect(canAccessAdminRoute("/admin/ops-console", operator)).toBe(true);
    // IA-06 (Owner 승인 2026-10-30): 최고관리자 전용 메뉴 화면은 화면 자체를 최고관리자로 (예전: 열람 전원·작업만 최고관리자)
    expect(canAccessAdminRoute("/admin/runtime-health", operator)).toBe(false);
    expect(canAccessAdminRoute("/admin/runtime-health", superAdmin)).toBe(true);
  });

  it("키 없는 관리자 — 거래(O-2)·거래 채팅은 전원, 커뮤니티·채팅은 키 필요", () => {
    // 어드민 감사 2단계 결정 2 (2026-12-03): 마켓 회원 조회 = 거래 Admin(O-2 전원) — G-15(users) 대체. 정지·해제는 action users
    expect(canAccessAdminRoute("/admin/trade/members", bare)).toBe(true);
    expect(canActOnAdminRoute("/admin/trade/members", bare)).toBe(false);
    expect(canActOnAdminRoute("/admin/trade/members", { role: "admin", permissions: ["users"] })).toBe(true);
    expect(canAccessAdminRoute("/admin/trade/products", bare)).toBe(true);
    expect(canAccessAdminRoute("/admin/chats?type=trade", bare)).toBe(true);
    expect(canAccessAdminRoute("/admin/chats/reported?domain=trade", bare)).toBe(true);
    expect(canAccessAdminRoute("/admin/chats/reported", bare)).toBe(false);
    expect(canAccessAdminRoute("/admin/chats", bare)).toBe(false);
    expect(canAccessAdminRoute("/admin/community/posts", bare)).toBe(false);
    expect(canAccessAdminRoute("/admin/community", bare)).toBe(true);
    // RS-04 (Owner 승인 2026-10-30): 문의 화면 = support 키 (예전: 전원). 역할 기본 권한에 support 가 들어 있어 기존 운영자는 그대로.
    expect(canAccessAdminRoute("/admin/community/support", bare)).toBe(false);
    expect(canAccessAdminRoute("/admin/community/support", { role: "admin", permissions: ["support"] })).toBe(true);
    expect(canAccessAdminRoute("/admin/order-chats", { role: "admin", permissions: ["business"] })).toBe(true);
    expect(canAccessAdminRoute("/admin/chats?type=store_order", { role: "admin", permissions: ["business"] })).toBe(true);
  });

  it("커뮤니티 조회 영역은 boards·reports·ads·point 중 하나", () => {
    expect(canAccessAdminRoute("/admin/community/members", { role: "admin", permissions: ["ads"] })).toBe(true);
    expect(canAccessAdminRoute("/admin/community/reports", { role: "admin", permissions: ["ads"] })).toBe(false);
    expect(canActOnAdminRoute("/admin/community/promotions", { role: "admin", permissions: ["ads"] })).toBe(true);
  });

  it("users 키는 users_edit_membership 을 포함한다 (permissionKeyAllowed 와 동일)", () => {
    const actor: AdminRouteAccessActor = { role: "admin", permissions: ["users"] };
    expect(canAccessAdminRoute("/admin/users", actor)).toBe(true);
  });
});
