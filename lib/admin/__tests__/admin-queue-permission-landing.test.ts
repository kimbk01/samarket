/**
 * 재감사 v2 §6-d — 처리 대기 칸의 권한(`requiredPermission`) = 그 칸을 누르면 가는 처리 화면(`listHref`)의 열람 권한.
 * 칸 권한이 화면보다 넓으면 숫자를 본 관리자가 화면에서 막히고, 좁으면 화면을 쓸 수 있는 관리자에게 숫자가 안 보인다.
 */
import { describe, expect, it } from "vitest";
import { ADMIN_ACTION_QUEUE_REGISTRY } from "@/lib/admin/admin-action-queue-registry";
import { canAccessAdminRoute, type AdminRouteAccessActor } from "@/lib/admin/access/admin-route-access";

/**
 * 2026-12-04 이 시험이 찾은 다른 칸의 어긋남 — 칸 권한이 화면보다 좁음(화면은 관리자 전원). 새 어긋남은 이 목록에 넣지 말고 고친다.
 * - user_charges·cash_charges: 2026-12-04 고침(충전 승인 화면 = 탭별 목록 API 키 · admin-route-access.ts).
 * - trade_user_reports: 거래 신고 화면은 Owner 결정 O-2(거래 = 활성 관리자 전원)이고 승인 설계 §4-3 도 거래를 제외한다 →
 *   화면을 reports 키로 좁히면 O-2 와 충돌. 충돌 그대로 보고(Owner 결정 대기) — 결정되면 여기서 지운다.
 */
const REPORTED_OUT_OF_SCOPE = new Set([
  "trade_user_reports: reports but anyone opens /admin/trade/reports?scope=user",
]);

const BARE: AdminRouteAccessActor = { role: "admin", permissions: ["__none__"] };
const withKey = (k: string): AdminRouteAccessActor => ({ role: "admin", permissions: [k] });

describe("처리 대기 칸 권한 = 처리 화면 열람 권한 (§6-d)", () => {
  it("거래 채팅 신고 칸: chats 권한 관리자는 처리 화면을 열고, 권한 없는 관리자는 칸도 화면도 없다", () => {
    const def = ADMIN_ACTION_QUEUE_REGISTRY.find((d) => d.key === "trade_chat_reports")!;
    expect(def.listHref).toBeTruthy();
    expect(canAccessAdminRoute(def.listHref!, withKey(String(def.requiredPermission)))).toBe(true);
    expect(canAccessAdminRoute(def.listHref!, BARE)).toBe(def.requiredPermission == null);
  });

  it("재발 방지 — 모든 활성 칸: 칸 권한만 가진 관리자는 화면을 열 수 있다 · 권한 있는 칸의 화면은 권한 없는 관리자가 못 연다", () => {
    const mismatches: string[] = [];
    for (const def of ADMIN_ACTION_QUEUE_REGISTRY) {
      if (def.lifecycle !== "active" || !def.listHref) continue;
      const actor = def.requiredPermission ? withKey(def.requiredPermission) : BARE;
      if (!canAccessAdminRoute(def.listHref, actor)) mismatches.push(`${def.key}: ${def.requiredPermission} cannot open ${def.listHref}`);
      if (def.requiredPermission && canAccessAdminRoute(def.listHref, BARE)) {
        mismatches.push(`${def.key}: ${def.requiredPermission} but anyone opens ${def.listHref}`);
      }
    }
    expect(mismatches.filter((m) => !REPORTED_OUT_OF_SCOPE.has(m))).toEqual([]);
  });
});
