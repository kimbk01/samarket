/**
 * 정보 공유 단독 운영 1단계 (2026-12-01) — 신고함 메뉴 = 정보 공유 신고(reports 키) + 모임 신고(moim 키) 두 탭.
 * 재감사 지적: 모임 신고 메뉴 leaf 를 신고함으로 합친 뒤, moim 권한만 있는 관리자는 메뉴에서 모임 신고로 갈 수 없었다.
 * 동작 시험: 실제 메뉴 트리를 권한별 actor 로 걸러 신고함 leaf 가 어느 주소로 보이는지 확인한다.
 */
import { describe, expect, it } from "vitest";
import { adminMenu, type AdminMenuItem } from "@/components/admin/admin-menu";
import { filterAdminMenuByAccess } from "@/lib/admin/access/admin-access-ui";
import type { AdminRouteAccessActor } from "@/lib/admin/access/admin-route-access";

function findLeaf(items: readonly AdminMenuItem[], key: string): AdminMenuItem | undefined {
  for (const it of items) {
    if (it.key === key) return it;
    const hit = it.children?.length ? findLeaf(it.children, key) : undefined;
    if (hit) return hit;
  }
  return undefined;
}

const MOIM_ONLY: AdminRouteAccessActor = { role: "admin", permissions: ["moim"] };
const REPORTS_ONLY: AdminRouteAccessActor = { role: "admin", permissions: ["reports"] };
const BOTH: AdminRouteAccessActor = { role: "admin", permissions: ["reports", "moim"] };
const NEITHER: AdminRouteAccessActor = { role: "admin", permissions: ["boards"] };

describe("신고함 메뉴 — 권한이 다른 두 탭", () => {
  it("메뉴 원본: 정본 주소는 정보 공유 신고, 모임 신고는 matchPaths·fallbackPaths", () => {
    const leaf = findLeaf(adminMenu, "community-feed-reports");
    expect(leaf?.path).toBe("/admin/community/reports");
    expect(leaf?.matchPaths).toContain("/admin/community/moims/reports");
    expect(leaf?.fallbackPaths).toEqual(["/admin/community/moims/reports"]);
  });

  it("moim 권한만 → 신고함이 보이고 모임 신고로 연다", () => {
    expect(findLeaf(filterAdminMenuByAccess(adminMenu, MOIM_ONLY), "community-feed-reports")?.path).toBe(
      "/admin/community/moims/reports"
    );
  });

  it("reports 권한만 / 둘 다 → 정보 공유 신고로 연다", () => {
    expect(findLeaf(filterAdminMenuByAccess(adminMenu, REPORTS_ONLY), "community-feed-reports")?.path).toBe(
      "/admin/community/reports"
    );
    expect(findLeaf(filterAdminMenuByAccess(adminMenu, BOTH), "community-feed-reports")?.path).toBe("/admin/community/reports");
  });

  it("둘 다 없음 → 신고함 숨김", () => {
    expect(findLeaf(filterAdminMenuByAccess(adminMenu, NEITHER), "community-feed-reports")).toBeUndefined();
  });
});
