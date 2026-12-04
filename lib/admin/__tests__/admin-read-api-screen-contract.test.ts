/**
 * 어드민 재감사 v2 §4-3 · §1-5 · §1-6 — 「화면 권한 ⊂ API 권한」 대조 (CI).
 *
 * ① 관리자 전원 읽기 GET 은 등록부(`admin-read-api-registry.ts`)의 화면·셸 공통·화면 없음 중 한 곳에 있다.
 * ② 등록된 화면이 모두 키·최고관리자 요구이면 처리기는 `requireAdminReadFor(같은 주소)` 를 쓴다 (권한표를 바꾸면 API 도 따라간다).
 * ③ 화면보다 좁은 API 를 부르는 화면 부품은 같은 판정 줄로 버튼·탭을 막는다 (1-5 수수료 편집기 · 1-6 포인트 탭·정산 조정).
 */
import { describe, expect, it, vi } from "vitest";
import {
  adminRouteFiles,
  apiPathOfRouteFile,
  exportedHandlers,
  isPendingDeletionRouteFile,
  readRepo,
  stripComments,
  walkFiles,
} from "@/lib/admin/__tests__/admin-route-static-scan";
import {
  ADMIN_READ_API_COMMON,
  ADMIN_READ_API_NO_SCREEN,
  ADMIN_READ_API_SCREENS,
} from "@/lib/admin/access/admin-read-api-registry";
import { resolveAdminRouteAccess } from "@/lib/admin/access/admin-route-access";
import { adminReadApiAllowed } from "@/lib/admin/access/require-admin-read-for";

vi.mock("server-only", () => ({}));

const ANY_GUARD = /\b(?:requireAdminApiUser|isRouteAdmin|requireAdminApiActor|requireAdminFirst)\s*\(/;
/** 키·도메인·최고관리자 판정(인라인 키 판정 포함) — 있으면 관리자 전원 GET 이 아니다 */
const KEYED_GUARD =
  /\b(?:requireAdminPermission\w*|requireSuperAdmin|requireTrade\w*|requireCommunityAdmin|requireChatRoomAdmin\w*|requireAnyAdminPermission|requireAdsWriteAdmin|gateAdminActorPermission\w*|requireAdminReadFor|requireAdminMoneyAction|requireChat\w*Admin|permissionKeyAllowed|requireAdmin[A-Z]\w*Store)\s*\(/;

function allAdminGets(): string[] {
  const out: string[] = [];
  for (const f of adminRouteFiles()) {
    if (isPendingDeletionRouteFile(f)) continue;
    for (const h of exportedHandlers(stripComments(readRepo(f)))) {
      if (h.method !== "GET") continue;
      if (ANY_GUARD.test(h.body) && !KEYED_GUARD.test(h.body)) out.push(apiPathOfRouteFile(f));
    }
  }
  return out.sort();
}

function getHandlerOf(api: string): string | null {
  const f = adminRouteFiles().find((x) => apiPathOfRouteFile(x) === api);
  if (!f) return null;
  return exportedHandlers(stripComments(readRepo(f))).find((h) => h.method === "GET")?.body ?? null;
}

const screenHref = (s: string) => s.replace(/\[[^\]]+\]/g, "x");

describe("① 관리자 전원 GET = 등록부 한 곳", () => {
  it("등록부에 없는 관리자 전원 GET 0개", () => {
    const missing = allAdminGets().filter(
      (a) => !ADMIN_READ_API_SCREENS[a] && !ADMIN_READ_API_COMMON[a] && !ADMIN_READ_API_NO_SCREEN[a]
    );
    expect(missing).toEqual([]);
  });

  it("등록부 주소는 실제 GET 처리기가 있다 (지운 API 를 남기지 않는다)", () => {
    const all = [
      ...Object.keys(ADMIN_READ_API_SCREENS),
      ...Object.keys(ADMIN_READ_API_COMMON),
      ...Object.keys(ADMIN_READ_API_NO_SCREEN),
    ];
    expect(all.filter((a) => getHandlerOf(a) === null)).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
  });

  it("등록 화면은 권한표에 있는 화면이다", () => {
    const unknown: string[] = [];
    for (const [api, screens] of Object.entries(ADMIN_READ_API_SCREENS)) {
      for (const s of screens) if (!resolveAdminRouteAccess(screenHref(s)).matched) unknown.push(`${api} ← ${s}`);
    }
    expect(unknown).toEqual([]);
  });
});

describe("② 화면이 모두 키 요구면 API 도 같은 판정 (requireAdminReadFor)", () => {
  it.each(Object.entries(ADMIN_READ_API_SCREENS))("%s", (api, screens) => {
    const reqs = screens.map((s) => resolveAdminRouteAccess(screenHref(s)).requirement);
    const anyAdminScreen = reqs.some((r) => r.kind === "any_admin");
    const body = getHandlerOf(api) ?? "";
    if (!anyAdminScreen) expect(body, `${api} GET`).toContain(`requireAdminReadFor("${api}")`);
  });

  it("requireAdminReadFor 판정: 최고관리자 화면 API 는 키 운영자 403 · 최고관리자 통과", () => {
    const op = { role: "admin", permissions: ["business", "ads", "users", "chats"] };
    expect(adminReadApiAllowed("/api/admin/delivery-release-gate", op)).toBe(false);
    expect(adminReadApiAllowed("/api/admin/delivery-release-gate", { role: "super_admin", permissions: [] })).toBe(true);
    expect(adminReadApiAllowed("/api/admin/me", { role: "admin", permissions: [] })).toBe(true);
    expect(adminReadApiAllowed("/api/admin/not-registered", op)).toBeNull();
  });
});

/**
 * ③ 화면보다 좁은 API 를 부르는 부품 — 같은 파일 안에 그 API 와 같은 판정 줄의 화면 판정이 있어야 한다.
 * key = 부르는 주소(정규식) · gates = 그 파일에 있어야 하는 판정 문자열 중 하나.
 */
const STRICT_API_CLIENT_GATES: { api: RegExp; methods: RegExp; gates: string[]; why: string }[] = [
  {
    api: /\/api\/admin\/store-fee-policies(?!\/overview)/,
    methods: /method:\s*"(?:POST|PATCH|DELETE)"/,
    gates: ['useAdminWriteGuard("/admin/store-fee-policies")', 'useAdminRouteAction("/admin/store-fee-policies")', "isSuperAdmin"],
    why: "1-5 수수료 정책 쓰기 = 최고관리자 전용",
  },
  {
    api: /\/api\/admin\/users\/\$\{[^}]+\}\/points/,
    methods: /./,
    gates: ["ADMIN_MONEY_ACTION_ROUTE", "ADMIN_USER_POINTS_ACCESS_ROUTE"],
    why: "1-6 회원 포인트 읽기 = point 키 · 조정 = 재무 키(돈 처리)",
  },
];

describe("③ 화면은 열리는데 API 가 막는 버튼·탭 0개 (1-5 · 1-6)", () => {
  const files = walkFiles("components", (rel) => /\.tsx?$/.test(rel) && !rel.includes("__tests__"));
  it.each(STRICT_API_CLIENT_GATES)("$why", ({ api, methods, gates }) => {
    const bad: string[] = [];
    for (const f of files) {
      const src = stripComments(readRepo(f));
      if (!api.test(src) || !methods.test(src)) continue;
      if (!gates.some((g) => src.includes(g))) bad.push(f);
    }
    expect(bad).toEqual([]);
  });

  it("1-6 포인트 탭: 판정 줄은 읽기 API 와 같은 point 키, 막히면 API 를 부르지 않는다", () => {
    expect(resolveAdminRouteAccess("/admin/points").requirement).toEqual({ kind: "permission", key: "point" });
    const src = stripComments(readRepo("components/admin/users/AdminUserPointsSection.tsx"));
    expect(src).toMatch(/if \(!access\.allowed\)[\s\S]*?return \(/);
    expect(src).toContain("<AdminUserPointsSectionBody");
    const api = stripComments(readRepo("app/api/admin/users/[id]/points/route.ts"));
    expect(api).toContain('requireAdminPermission("point")');
  });

  it("1-5 수수료 편집기: 판정 줄 = 최고관리자 쓰기 (API 와 같음)", () => {
    expect(resolveAdminRouteAccess("/admin/store-fee-policies").actionRequirement).toEqual({ kind: "super_admin" });
    const src = stripComments(readRepo("components/admin/business/AdminBusinessCcManageEditors.tsx"));
    expect(src).toContain('useAdminWriteGuard("/admin/store-fee-policies")');
    // 재감사 v2 §6-11 S6: 누를 때 막기(guard()) 대신 같은 판정 줄의 꺼진 버튼 (AdminGuardedButton 이 눌림도 한 번 더 막음)
    expect(src.match(/<AdminGuardedButton\s+guardPath="\/admin\/store-fee-policies"/g) ?? []).toHaveLength(2);
    expect(src).not.toContain("feeWriteGuard.guard()");
  });
});
