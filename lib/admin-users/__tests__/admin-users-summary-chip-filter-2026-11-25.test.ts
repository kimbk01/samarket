/**
 * 관리자 회원 목록 상단 칩 — `null` 은 「그 조건 없이」(실기 2026-11-25: 관리자로 거르면 「전체 회원」=5·「매장 운영」=0 으로 바뀜)
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { adminMemberPrivilegeFilterPlan, adminMemberStoreFilterPlan } from "@/lib/admin-users/admin-member-list-query";

const route = readFileSync(resolve(process.cwd(), "app/api/admin/users/route.ts"), "utf8");

describe("요약 칩 조건 해석", () => {
  it("매장·관리 권한도 `=== undefined` 일 때만 화면 필터를 쓴다 (`??` 금지)", () => {
    expect(route).not.toMatch(/opts\?\.store \?\? storeFilter/);
    expect(route).not.toMatch(/opts\?\.privilege \?\? privilegeFilter/);
    expect(route).toContain("opts?.store === undefined ? storeFilter : opts.store");
    expect(route).toContain("opts?.privilege === undefined ? privilegeFilter : opts.privilege");
  });
  it("전체·매장 운영·관리자 칩은 매장·관리 권한을 null(조건 없음)로 센다", () => {
    // 재감사 v2 §5-5: 칩 숫자 = DB 함수 admin_member_list_counts 1회 — 화면의 매장·관리·상태 거름을 넘기지 않는다(검색·가입일만).
    // 숫자가 예전 count 와 같은지는 admin-users-list-call-budget.test.ts(고치기 전 스냅샷) · 마이그레이션 머리말(로컬 Postgres 대조).
    const call = route.slice(route.indexOf('.rpc("admin_member_list_counts"'), route.indexOf("})", route.indexOf('.rpc("admin_member_list_counts"')));
    expect(call).toContain("p_search");
    expect(call).not.toMatch(/storeFilter|privilegeFilter|statusFilter|\bverify\b|\borigin\b/);
  });
  it("null 이면 조건 없음", () => {
    expect(adminMemberStoreFilterPlan(null, ["a"])).toEqual({ empty: false, ops: [] });
    expect(adminMemberPrivilegeFilterPlan(null, ["a"])).toEqual({ empty: false, ops: [] });
  });
});
