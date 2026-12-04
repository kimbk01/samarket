/**
 * P2-12 — AD-04 (store-settlements GET 권한 키) · AD-05 (명시 빈 권한) · AD-10 (프로필 보정 시 권한 미러 금지).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultPermissionsForUiRole,
  resolveEffectiveStaffPermissionsFromStored,
} from "@/lib/admin/admin-user-server";

const src = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("AD-05 explicit empty permission set", () => {
  it("행 없음 → 티어 기본값 · 저장된 [] → 권한 없음", () => {
    expect(resolveEffectiveStaffPermissionsFromStored(undefined, "operator")).toEqual(
      defaultPermissionsForUiRole("operator")
    );
    expect(resolveEffectiveStaffPermissionsFromStored(null, "manager")).toEqual(
      defaultPermissionsForUiRole("manager")
    );
    expect(resolveEffectiveStaffPermissionsFromStored([], "manager")).toEqual([]);
    expect(resolveEffectiveStaffPermissionsFromStored(["users"], "manager")).toEqual(["users"]);
  });

  it("staff 목록·멤버십 목록은 같은 해석 함수를 쓰고 `.length ?` 기본값 대체를 하지 않는다", () => {
    for (const rel of ["app/api/admin/staff/route.ts", "app/api/admin/staff/memberships/route.ts"]) {
      const s = src(rel);
      expect(s, rel).toContain("resolveEffectiveStaffPermissionsFromStored(");
      expect(s, rel).not.toMatch(/\?\.length\s*\n?\s*\?/);
    }
    const staff = src("app/api/admin/staff/route.ts");
    expect(staff).not.toContain("body.permissions.length > 0");
  });
});

describe("AD-10 users/[id] profile ensure", () => {
  // 재감사 v2 §7 (2026-12-04): 호출처 0 이던 `_ensureProfileRow`(test_users → Auth·프로필 생성)는 삭제했다.
  // 계약(test_users.role 로 권한 미러를 쓰지 않는다)은 함수가 다시 생겨도 지켜지게 route 전체에서 본다.
  it("죽은 프로필 생성 경로가 없고, test_users.role 로 권한 미러(role·is_admin·manual_account_type=admin)를 쓰지 않는다", () => {
    const route = src("app/api/admin/users/[id]/route.ts");
    expect(route).not.toContain("_ensureProfileRow");
    expect(route).not.toContain("ensureAuthUserFromTestRow");
    expect(route).not.toMatch(/manual_account_type:\s*"admin"/);
    expect(route).not.toContain('role = "super_admin"');
  });
});
