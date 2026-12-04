/**
 * 어드민 감사 2단계 — 권한 판정 단일 규칙과 화면 접근표 (docs/audit/admin-full-audit-2026-12-03.md §5-2).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { adminPermissionKeyAllowed } from "@/lib/admin/access/admin-permission-implication";
import { permissionKeyAllowed } from "@/lib/admin/admin-user-server";
import { resolveAdminRouteAccess, canAccessAdminRoute } from "@/lib/admin/access/admin-route-access";
import { ADMIN_PERMISSION_KEYS } from "@/lib/types/admin-staff";
import { DEFAULT_PERMISSIONS_BY_ROLE } from "@/lib/admin-users/admin-permissions";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
const operator = (permissions: string[]) => ({ role: "admin", permissions });
const superAdmin = { role: "super_admin", permissions: [] as string[] };

describe("권한 키 단일 규칙", () => {
  it("재무(finance)는 예전 point 키로도 인정 — 운영 DB 권한 행을 바꾸지 않아도 오늘 하던 일 유지", () => {
    expect(adminPermissionKeyAllowed(["point"], "finance")).toBe(true);
    expect(adminPermissionKeyAllowed(["business"], "finance")).toBe(false);
    expect(adminPermissionKeyAllowed(["finance"], "finance")).toBe(true);
    expect(adminPermissionKeyAllowed(["finance"], "point")).toBe(false);
  });

  it("users 는 users_edit_membership 을 포함 (예전 규칙 그대로)", () => {
    expect(adminPermissionKeyAllowed(["users"], "users_edit_membership")).toBe(true);
  });

  it("서버 판정 permissionKeyAllowed 가 단일 규칙과 같다", () => {
    expect(permissionKeyAllowed(["point"], "finance")).toBe(true);
    expect(permissionKeyAllowed(["business"], "finance")).toBe(false);
  });

  it("규칙을 복사해 둔 곳이 없다 — 모두 단일 규칙을 부른다", () => {
    for (const f of [
      "lib/admin/admin-user-server.ts",
      "lib/admin-permission.ts",
      "lib/admin/access/admin-permission-scope.ts",
      "lib/admin/access/admin-route-access.ts",
      "lib/admin/admin-action-queue.ts",
    ]) {
      const src = read(f);
      expect(src, f).toContain("adminPermissionKeyAllowed");
      expect(src, f).not.toMatch(/key === "users_edit_membership" && [a-zA-Z.]*permissions\.includes\("users"\)/);
    }
  });

  it("재무 키가 키 목록·기본 권한(관리자 이상)에 있고, 운영자 기본에는 없다(결정 12)", () => {
    expect(ADMIN_PERMISSION_KEYS).toContain("finance");
    expect(DEFAULT_PERMISSIONS_BY_ROLE.manager).toContain("finance");
    expect(DEFAULT_PERMISSIONS_BY_ROLE.master).toContain("finance");
    expect(DEFAULT_PERMISSIONS_BY_ROLE.operator).not.toContain("finance");
  });
});

describe("화면 접근표 — API 와 같은 판정", () => {
  it("PM4 감사 기록 = 최고관리자", () => {
    expect(resolveAdminRouteAccess("/admin/audit-logs").requirement).toEqual({ kind: "super_admin" });
    expect(canAccessAdminRoute("/admin/audit-logs/abc", operator(["users"]))).toBe(false);
    expect(canAccessAdminRoute("/admin/audit-logs", superAdmin)).toBe(true);
  });

  it("PM13 백업 보관 기록 = 최고관리자 (재무 화면 규칙보다 먼저)", () => {
    expect(canAccessAdminRoute("/admin/finance/archive", operator(["business"]))).toBe(false);
    expect(canAccessAdminRoute("/admin/finance", operator(["business"]))).toBe(true);
  });

  it("결정 2 — 마켓 회원 = 거래 Admin(활성 관리자 전원), 정지·해제는 users", () => {
    const r = resolveAdminRouteAccess("/admin/trade/members");
    expect(r.requirement).toEqual({ kind: "domain", guard: "trade" });
    expect(r.actionRequirement).toEqual({ kind: "permission", key: "users" });
    expect(canAccessAdminRoute("/admin/trade/members", operator([]))).toBe(true);
  });

  it("PM14 수동 지급·만료 실행 버튼 = 최고관리자, 포인트 화면 열기는 point 그대로", () => {
    expect(resolveAdminRouteAccess("/admin/point-executions").actionRequirement).toEqual({ kind: "super_admin" });
    expect(resolveAdminRouteAccess("/admin/points/expire/run").actionRequirement).toEqual({ kind: "super_admin" });
    expect(canAccessAdminRoute("/admin/points/expire", operator(["point"]))).toBe(true);
  });

  it("PM6·PM9 앱 버전·일반 설정 저장 = settings, 화면 조회는 전원", () => {
    expect(resolveAdminRouteAccess("/admin/app/meta").actionRequirement).toEqual({ kind: "permission", key: "settings" });
    expect(resolveAdminRouteAccess("/admin/settings").actionRequirement).toEqual({ kind: "permission", key: "settings" });
    expect(canAccessAdminRoute("/admin/app/meta", operator([]))).toBe(true);
  });

  it("PM1 돈이 오가는 버튼 판정용 경로 = finance — /admin/finance 규칙보다 먼저라 business 로 돌아가지 않는다", () => {
    expect(resolveAdminRouteAccess("/admin/finance/money-actions").actionRequirement).toEqual({ kind: "permission", key: "finance" });
    expect(canAccessAdminRoute("/admin/finance/money-actions", operator(["business"]))).toBe(false);
    expect(canAccessAdminRoute("/admin/finance/money-actions", operator(["business", "point"]))).toBe(true);
    for (const f of [
      "components/admin/gift/panels/AdminGiftRailPayoutForm.tsx",
      "components/admin/gift/panels/AdminGiftInstanceDetailConsole.tsx",
      "components/admin/stores/AdminStoreCommissionLedgerPage.tsx",
      "components/finance/AdminFinanceSettingsView.tsx",
    ]) {
      const src = read(f);
      expect(src, f).toContain('useAdminWriteGuard("/admin/finance/money-actions")');
      // 재감사 v2 §6-11 S6: 꺼진 버튼 + 이유(AdminGuardedButton·buttonProps), 핸들러는 조용한 확인
      expect(src, f).toContain("if (!moneyGuard.allowed) return;");
      expect(src, f).toMatch(/guardPath="\/admin\/finance\/money-actions"|moneyGuard\.buttonProps/);
      expect(src, f).not.toContain(".guard()");
    }
  });

  it("PM9 앱 설정 저장은 바꾼 칸만 보낸다 — 마켓 › 거래 정책 저장이 거래 Admin 가드(O-2)로 판정되게", () => {
    const src = read("lib/admin-settings/app-settings-client.ts");
    // 어드민 감사 5단계 SY3: 본문은 여러 줄 (`settings: partial` + `expectedUpdatedAt`)
    expect(src).toMatch(/JSON\.stringify\(\{\s*settings: partial,/);
    expect(src).not.toContain("JSON.stringify({ settings: getAppSettings(),");
  });

  it("PM1 캐시 충전 승인 버튼 = finance (예전 point 키 인정)", () => {
    const r = resolveAdminRouteAccess("/admin/delivery-ads/cash-charges");
    expect(r.actionRequirement).toEqual({ kind: "permission", key: "finance" });
  });

  it("PM15 philife 옛 주소는 화면을 다시 내보내지 않고 정보 공유 주소로 넘긴다", () => {
    // 어드민 감사 9단계 L6: 화면 파일 없이 next.config 이동 표(config/admin-legacy-redirects.json)가 넘긴다
    const rules = JSON.parse(read("config/admin-legacy-redirects.json")) as Array<{ source: string; destination: string }>;
    for (const sub of ["", "/reports", "/settings", "/sections", "/topics"]) {
      const source = `/admin/philife${sub}`;
      expect(rules.find((r) => r.source === source)?.destination, source).toBe(`/admin/community${sub}`);
      expect(() => read(`app${source}/page.tsx`), source).toThrow();
    }
  });

  it("PM11 테스트 계정 전환 부품은 보일 때만 관리자 목록을 읽는다", () => {
    const src = read("components/admin/AdminTestSwitcher.tsx");
    expect(src).toMatch(/useEffect\(\(\) => \{\s*if \(!show\) return;\s*void fetch\("\/api\/admin\/staff"/);
  });
});
