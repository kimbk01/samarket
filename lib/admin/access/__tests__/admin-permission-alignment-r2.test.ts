/**
 * R2 권한 정렬 행렬 (Owner 승인 2026-10-30 · 감사 §C / 보충 §2 §4 §9).
 *
 * 원칙: 같은 업무 = 모든 진입점(중앙·도메인 화면)에서 같은 서버 권한 키.
 * 작업마다 actor {운영자 기본 · 운영자+point · 최고관리자} 에 대해
 *   메뉴 노출(filterAdminMenuByAccess) · 화면 작업(canActOnAdminRoute / resolveAdminRouteActionState) · API 가드(정적 소스)
 * 가 같은 키로 맞는지 확인한다.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { adminMenu, type AdminMenuItem } from "@/components/admin/admin-menu";
import { DEFAULT_PERMISSIONS_BY_ROLE } from "@/lib/admin-users/admin-permissions";
import { getPermissionLabel } from "@/lib/admin-users/admin-permissions-label-i18n";
import { ADMIN_PERMISSION_KEYS } from "@/lib/types/admin-staff";
import { adminPermissionsLabelsMessages } from "@/lib/i18n/catalog/admin-permissions-labels";
import {
  canAccessAdminRoute,
  canActOnAdminRoute,
  type AdminRouteAccessActor,
} from "@/lib/admin/access/admin-route-access";
import { filterAdminMenuByAccess, resolveAdminRouteActionState } from "@/lib/admin/access/admin-access-ui";
import { adminMemberSharedMessages } from "@/lib/i18n/catalog/admin-member-shared";
import {
  isCampaignCreateSendCausing,
  isCampaignEditSendAffecting,
  isCampaignSendCausingAction,
} from "@/lib/admin/notification-campaigns/campaign-send-permission";

const ROOT = path.resolve(__dirname, "../../../..");

const OPERATOR: AdminRouteAccessActor = { role: "admin", permissions: [...DEFAULT_PERMISSIONS_BY_ROLE.operator] };
const OPERATOR_POINT: AdminRouteAccessActor = {
  role: "admin",
  permissions: [...DEFAULT_PERMISSIONS_BY_ROLE.operator, "point"],
};
const SUPER: AdminRouteAccessActor = { role: "super_admin", permissions: [...DEFAULT_PERMISSIONS_BY_ROLE.master] };
const BARE: AdminRouteAccessActor = { role: "admin", permissions: [] };

type Expect3 = readonly [operator: boolean, operatorPoint: boolean, superAdmin: boolean];
const ACTORS = [OPERATOR, OPERATOR_POINT, SUPER] as const;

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

function menuVisible(p: string, actor: AdminRouteAccessActor): boolean {
  return menuPaths(filterAdminMenuByAccess(adminMenu, actor)).has(p);
}

function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

/** `app/api/admin/<route>` 의 export 핸들러 본문 (주석 제거). */
function handler(route: string, method: string): string {
  const src = stripComments(readFileSync(path.join(ROOT, "app/api/admin", route), "utf8"));
  const start = src.search(new RegExp(`export (async )?function ${method}\\b`));
  if (start < 0) throw new Error(`${route}: no ${method}`);
  const rest = src.slice(start + 1);
  const next = rest.search(/\nexport /);
  return next < 0 ? rest : rest.slice(0, next);
}

/** 정보 공유 5단계 D7: 범위 권한 가드(`requireAdminPermissionInScope("키", 범위)`)도 같은 키 */
const permRe = (key: string) => new RegExp(`requireAdminPermission(?:InScope)?\\("${key}"`);

function expectMatrix(fn: (a: AdminRouteAccessActor) => boolean, expected: Expect3, label: string) {
  expect(ACTORS.map(fn), label).toEqual([...expected]);
}

describe("R2 · 권한 키 정의 (RS-04 support)", () => {
  it("support 키 = 타입·키 목록·라벨·전 역할 기본값", () => {
    expect(ADMIN_PERMISSION_KEYS).toContain("support");
    expect(({ ...adminPermissionsLabelsMessages.ko, ...adminMemberSharedMessages.ko } as Record<string, string>).admin_perm_support).toBe("고객지원");
    expect(({ ...adminPermissionsLabelsMessages.en, ...adminMemberSharedMessages.en } as Record<string, string>).admin_perm_support).toBe("Customer support");
    expect(getPermissionLabel("support")).not.toBe("support");
    for (const role of ["operator", "manager", "master"] as const) {
      expect(DEFAULT_PERMISSIONS_BY_ROLE[role], role).toContain("support");
    }
  });
});

describe("R2 · MB-01 거래 회원 계정 정지 = users", () => {
  it("화면 작업(중앙 /admin/users 기준) · API 같은 키", () => {
    expectMatrix((a) => canActOnAdminRoute("/admin/users", a), [true, true, true], "action");
    expect(canActOnAdminRoute("/admin/users", BARE)).toBe(false);
    expect(handler("trade/members/[id]/moderation/route.ts", "POST")).toMatch(permRe("users"));
    expect(handler("users/[id]/moderation/route.ts", "POST")).toMatch(permRe("users"));
    // 같은 공용 처리
    expect(handler("trade/members/[id]/moderation/route.ts", "POST")).toContain("handleAdminMemberModerationPost(");
    // 어드민 감사 2단계 결정 2 (2026-12-03): 마켓 회원 화면 버튼은 그 화면 접근표(`/admin/trade/members` action = users)로 판정 — 같은 users 키
    expect(readFileSync(path.join(ROOT, "components/admin/trade/members/TradeMemberDetailPage.tsx"), "utf8")).toContain(
      'useAdminRouteAction("/admin/trade/members")'
    );
    expectMatrix((a) => canActOnAdminRoute("/admin/trade/members", a), [true, true, true], "trade members action");
    expect(canActOnAdminRoute("/admin/trade/members", BARE)).toBe(false);
  });
});

describe("R2 · FN-01 거래 포인트 쓰기 = point", () => {
  it("메뉴 · 화면 작업 · API 같은 키 (조회 GET 은 거래 가드 유지)", () => {
    // 광고 설계 v4 7-18 (2026-12-01): 마켓 포인트 충전 메뉴는 빠지고 옛 주소는 광고·배너 › 충전 승인으로 넘긴다 (접근표 point 키는 그대로)
    expectMatrix((a) => canAccessAdminRoute("/admin/trade/point-charges", a), [false, true, true], "route point-charges");
    expectMatrix((a) => menuVisible("/admin/trade/points", a), [true, true, true], "menu trade points (조회)");
    expectMatrix((a) => canActOnAdminRoute("/admin/trade/points", a), [false, true, true], "action adjust");
    expect(resolveAdminRouteActionState({ href: "/admin/trade/points", actor: OPERATOR, actorLoading: false }).reason).toContain(
      "포인트 운영"
    );
    expect(handler("trade/point-charges/[id]/route.ts", "PATCH")).toMatch(permRe("point"));
    expect(handler("point-charges/[id]/route.ts", "PATCH")).toMatch(permRe("point"));
    expect(handler("trade/points/adjust/route.ts", "POST")).toMatch(permRe("point"));
    expect(handler("points/adjust/route.ts", "POST")).toMatch(permRe("point"));
    expect(handler("trade/points/adjust/route.ts", "GET")).toContain("requireTradeAdmin(");
    expect(handler("trade/point-charges/[id]/route.ts", "GET")).toContain("requireTradeAdmin(");
  });
});

describe("R2 · IA-01 푸시 캠페인 실제 발송 = manage", () => {
  it("메뉴는 전원 · 발송 CTA · API 같은 키 · 초안/본인 테스트 발송은 기존 가드", () => {
    expectMatrix((a) => menuVisible("/admin/notifications", a), [true, true, true], "menu");
    expectMatrix((a) => canActOnAdminRoute("/admin/notifications", a), [false, false, true], "send action");
    expect(
      resolveAdminRouteActionState({ href: "/admin/notifications/abc", actor: OPERATOR_POINT, actorLoading: false }).reason
    ).toContain("관리/보고");
    expect(handler("notification-campaigns/[campaignId]/send/route.ts", "POST")).toMatch(permRe("manage"));
    const actions = handler("notification-campaigns/[campaignId]/actions/route.ts", "POST");
    expect(actions).toContain("isCampaignSendCausingAction(action)");
    expect(actions).toMatch(permRe("manage"));
    const patch = handler("notification-campaigns/[campaignId]/route.ts", "PATCH");
    expect(patch).toContain("isCampaignSendCausingAction(statusAction)");
    expect(patch).toMatch(permRe("manage"));
    const create = handler("notification-campaigns/route.ts", "POST");
    expect(create).toContain("isCampaignCreateSendCausing(");
    expect(create).toMatch(permRe("manage"));
    const testSend = handler("notification-campaigns/[campaignId]/test-send/route.ts", "POST");
    expect(testSend).toContain("requireAdminApiUser(");
    // 본인 시험은 기존 가드 그대로, 본인 외 회원에게 보내면 실제 발송과 같은 manage (알림 1단계 재감사 · 작성 창 시험 라우트와 같은 기준)
    // 알림 1단계 재감사(이미 읽은 관리자로 manage 판정) + 정보 공유 5단계 D7(정보 공유 알림만 `community` 키도 인정)
    expect(testSend).toMatch(/if \(userIds\.some\(\(uid\) => uid !== admin\.userId\)\) \{[\s\S]*?const byKey = await requireAdminPermissionForApiUser\(admin, "manage"\);[\s\S]*?requireAdminPermissionInScope\("manage"/);
  });

  it("발송을 일으키는 작업 판정", () => {
    expect(isCampaignSendCausingAction("schedule")).toBe(true);
    expect(isCampaignSendCausingAction("resume")).toBe(true);
    for (const a of ["cancel", "stop_sending", "pause", "stop_recurring", "archive", "unarchive", "duplicate", null]) {
      expect(isCampaignSendCausingAction(a), String(a)).toBe(false);
    }
    expect(isCampaignCreateSendCausing({ saveAsDraft: true, sendMode: "scheduled" })).toBe(false);
    expect(isCampaignCreateSendCausing({ saveAsDraft: false, sendMode: "immediate" })).toBe(false);
    expect(isCampaignCreateSendCausing({ saveAsDraft: false, sendMode: "scheduled" })).toBe(true);
    expect(isCampaignCreateSendCausing({ saveAsDraft: false, sendMode: "recurring" })).toBe(true);
    expect(isCampaignEditSendAffecting("draft")).toBe(false);
    expect(isCampaignEditSendAffecting("scheduled")).toBe(true);
    expect(isCampaignEditSendAffecting("paused")).toBe(true);
  });
});

describe("R2 · RS-04 고객지원 = support · 매장 신고 = business (감사 v2 매장-10)", () => {
  it("중앙·거래·커뮤니티 문의 화면 = 같은 키 (역할 기본값으로 기존 운영자 유지)", () => {
    for (const p of ["/admin/support", "/admin/trade/support", "/admin/community/support"]) {
      expectMatrix((a) => menuVisible(p, a), [true, true, true], `menu ${p}`);
      expectMatrix((a) => canAccessAdminRoute(p, a), [true, true, true], `view ${p}`);
      expect(canAccessAdminRoute(p, BARE), p).toBe(false);
      expect(canAccessAdminRoute(p, { role: "admin", permissions: ["support"] }), p).toBe(true);
    }
    expect(handler("support/cases/route.ts", "GET")).toMatch(permRe("support"));
    expect(handler("support/cases/[caseId]/route.ts", "GET")).toMatch(permRe("support"));
    expect(handler("support/cases/[caseId]/route.ts", "PATCH")).toMatch(permRe("support"));
    expectMatrix((a) => canAccessAdminRoute("/admin/store-reports", a), [true, true, true], "store-reports");
    // DIPICK 어드민 감사 v2 매장-10: 매장 신고 보기·처리 = 같은 business 키
    expect(canAccessAdminRoute("/admin/store-reports", { role: "admin", permissions: ["business"] })).toBe(true);
    expect(canAccessAdminRoute("/admin/store-reports", { role: "admin", permissions: ["reports"] })).toBe(false);
    expect(handler("store-reports/route.ts", "GET")).toMatch(permRe("business"));
    expect(handler("store-reports/[reportId]/route.ts", "PATCH")).toMatch(permRe("business"));
  });
});

describe("R2 · IA-02 / J-6 / FN-03 정책 화면", () => {
  it("회원 혜택 = users (화면·쓰기 API)", () => {
    expectMatrix((a) => menuVisible("/admin/member-benefits", a), [true, true, true], "menu");
    expectMatrix((a) => canActOnAdminRoute("/admin/member-benefits", a), [true, true, true], "action");
    expect(canAccessAdminRoute("/admin/member-benefits", BARE)).toBe(false);
    expect(handler("member-benefits/route.ts", "POST")).toMatch(permRe("users"));
    expect(handler("member-benefits/[id]/route.ts", "PATCH")).toMatch(permRe("users"));
  });

  it.each([
    ["/admin/home-feed", "home-feed-policies/route.ts", "PUT", "home-feed-policies/route.ts"],
    ["/admin/personalized-feed", "personalized-feed-policies/route.ts", "PUT", "personalized-feed-policies/route.ts"],
    ["/admin/exposure-policies", "exposure-policies/[id]/route.ts", "PATCH", "exposure-policies/route.ts"],
  ])("%s — 조회 전원 · 쓰기 최고관리자 (화면 유지)", (page, route, method, readRoute) => {
    expectMatrix((a) => canAccessAdminRoute(page, a), [true, true, true], `view ${page}`);
    expectMatrix((a) => canActOnAdminRoute(page, a), [false, false, true], `action ${page}`);
    expect(handler(route, method)).toContain("requireSuperAdmin(");
    expect(handler(readRoute, "GET")).not.toContain("requireSuperAdmin(");
    expect(existsSync(path.join(ROOT, "app", page, "page.tsx"))).toBe(true);
  });
});

describe("R2 · IA-06 최고관리자 메뉴 화면 = 화면 게이트도 최고관리자", () => {
  // 감사 v3 (2026-12-02): /admin/system·feed-emergency·memo 는 코드 삭제
  it.each(["/admin/runtime-health", "/admin/delivery-release-gate", "/admin/system/data-reset"])(
    "%s",
    (page) => {
      expectMatrix((a) => canAccessAdminRoute(page, a), [false, false, true], page);
      expectMatrix((a) => menuVisible(page, a), [false, false, true], `menu ${page}`);
    }
  );

});

describe("R2 · IA-07 / AD-06 매장·광고 쓰기 = business", () => {
  it.each([
    ["/admin/stores", "stores/[id]/route.ts", "PATCH"],
    ["/admin/business", "stores/[id]/route.ts", "PATCH"],
    ["/admin/delivery-ads/abc", "delivery-ads/[campaignId]/actions/route.ts", "POST"],
  ])("%s", (page, route, method) => {
    expectMatrix((a) => canAccessAdminRoute(page, a), [true, true, true], `view ${page}`);
    expectMatrix((a) => canActOnAdminRoute(page, a), [true, true, true], `action ${page}`);
    expect(canAccessAdminRoute(page, BARE)).toBe(true);
    expect(canActOnAdminRoute(page, BARE)).toBe(false);
    expect(resolveAdminRouteActionState({ href: page, actor: BARE, actorLoading: false }).reason).toContain("매장 (배달관련)");
    expect(handler(route, method)).toMatch(permRe("business"));
  });

  it("메뉴(입점 심사·매장 운영)는 전원", () => {
    expectMatrix((a) => menuVisible("/admin/stores", a), [true, true, true], "stores");
    expectMatrix((a) => menuVisible("/admin/business", a), [true, true, true], "business");
  });
});
