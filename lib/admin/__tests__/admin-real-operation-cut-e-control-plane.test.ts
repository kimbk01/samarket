import {
  ADMIN_ACTION_QUEUE_TOTAL_CATEGORIES,
  getAdminActionQueueCategoryDef,
} from "@/lib/admin/admin-action-queue-registry";
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ADMIN_BELL_CASH_SEMANTIC,
  ADMIN_REAL_OPERATION_CUT_E_LOCKED,
  CONTROL_PLANE_DEFINITION,
  CUT_A_D_PRODUCTION_CARRY,
  assertAdminRealOperationCutEControlPlaneHardLock,
} from "@/lib/admin/admin-real-operation-cut-e-control-plane-hard-lock";
import {
  adminActionCenterHref,
  sanitizeAdminReturnTo,
  withAdminReturnTo,
} from "@/lib/admin/admin-operation-return-context";
import {
  businessCcDeliveryAdsHref,
  businessCcFinanceHref,
  businessCcSupportHref,
} from "@/lib/admin-business/business-control-center-links";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("CUT E Control Plane", () => {
  it("locks anchors + carry", () => {
    expect(ADMIN_REAL_OPERATION_CUT_E_LOCKED).toBe(true);
    expect(assertAdminRealOperationCutEControlPlaneHardLock()).toBe(true);
    expect(CONTROL_PLANE_DEFINITION.entry).toBe("/admin");
    expect(CONTROL_PLANE_DEFINITION.newDbForbidden).toBe(true);
    expect(ADMIN_BELL_CASH_SEMANTIC.cashCategoryKey).toBe("cash_charges");
    expect(CUT_A_D_PRODUCTION_CARRY.financeProductionE2E).toBe("NOT_PROVEN");
    expect(CUT_A_D_PRODUCTION_CARRY.tabletControlPlane).toBe("NOT_PROVEN");
  });

  it("E17 — Cash queue count excludes AST-002 store_charges from actionable charges", () => {
    const queue = read("lib/admin/admin-action-queue.ts");
    expect(queue).toContain("charges: cash_charges + user_charges");
    expect(queue).toContain("business_cash_charge_requests");
    // AST-002 store_charges is a legacy archive category → never in the Bell total.
    expect(ADMIN_ACTION_QUEUE_TOTAL_CATEGORIES).not.toContain("store_charges");
    expect(ADMIN_ACTION_QUEUE_TOTAL_CATEGORIES).toContain("cash_charges");
    // 감사 v3 (2026-12-02): 연결 0 이던 DashboardUrgentBlock 삭제 — 캐시 충전 대기 = 레지스트리 cash_charges 한 곳
    expect(getAdminActionQueueCategoryDef("cash_charges").listHref).toBe("/admin/delivery-ads/cash-charges");
    expect(read("app/api/admin/customer-platform/overview/route.ts")).toContain(
      "cash_charge_pending: counts.cash_charges"
    );
  });

  it("E1/E13/E14 — Action Center deep-links domain hubs", () => {
    // Action Required deep-links come from the Action Queue registry.
    // 감사 v3 6-1: 승인 대기 화면에서 배달 광고 2종만
    expect(getAdminActionQueueCategoryDef("delivery_ad_ops").listHref).toBe(
      "/admin/advertising/approvals?kind=delivery_banner,delivery_sponsored"
    );
    // Feed queue UI lives on ad-applications (AdminFeedAdRequestQueue). There is no
    // /admin/feed-ad-requests list page — only /admin/feed-ad-requests/[id] detail.
    // 감사 2026-11-24: 피드 = 신청 원장 확인중 · 팝업 신청 = 전체 광고 팝업 확인중 (캠페인 목록엔 신청이 없다)
    expect(getAdminActionQueueCategoryDef("feed_ad_requests").listHref).toBe("/admin/advertising/applications?kind=feed_member&status=pending");
    expect(getAdminActionQueueCategoryDef("platform_popup_pending").listHref).toBe("/admin/advertising/approvals?kind=popup_owner");
    // ARO-OPS-UX-002-B6 — actionable = OPEN|WAITING_ADMIN control-plane filter
    expect(getAdminActionQueueCategoryDef("support_actionable").listHref).toBe(
      "/admin/support?filter=ACTIONABLE#action-required"
    );
    expect(adminActionCenterHref()).toBe("/admin#action-center");
  });

  it("E7–E10 — Store hub cross-links", () => {
    expect(businessCcFinanceHref("s1")).toContain("/admin/finance?tab=store&store=s1");
    expect(businessCcDeliveryAdsHref("s1")).toContain("view=actionable");
    expect(businessCcSupportHref("s1")).toContain("search=s1");
    expect(read("components/admin/business/AdminBusinessOpsOverview.tsx")).toContain(
      "data-admin-store-ops-hub-links"
    );
  });

  it("E16 — returnTo / view / tab navigation memory helpers", () => {
    expect(sanitizeAdminReturnTo("/admin?x=1")).toBe("/admin?x=1");
    expect(sanitizeAdminReturnTo("https://evil.test")).toBeNull();
    expect(withAdminReturnTo("/admin/delivery-ads", "/admin")).toContain("returnTo=%2Fadmin");
    // R7 목록 표준: `?view=` 는 useAdminListQuery 추가 키로 주소에 보존 (읽기·쓰기 모두).
    expect(read("components/admin/stores/AdminDeliveryAdsControlPlane.tsx")).toContain(
      'extras: ["view", "product"]'
    );
    expect(read("components/admin/business/AdminBusinessDetailPage.tsx")).toContain(
      'searchParams.get("tab")'
    );
  });

  it("E19/E20 — no new unified shell/db", () => {
    expect(CONTROL_PLANE_DEFINITION.newShellRoutesForbidden).toContain(
      "/admin/control-plane-v2"
    );
    // 어드민 감사 9단계 L4: 붙은 화면이 없던 AdminActionCenter 삭제 — 다시 생기지 않는다
    expect(existsSync(join(process.cwd(), "components/admin/dashboard/AdminActionCenter.tsx"))).toBe(false);
  });
});
