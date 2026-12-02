/**
 * ARO-AC-001 — Dashboard / Action Center contracts.
 * F4: `/admin` 런타임 처리대기는 `AdminDashboardPage` `#action-center` 목록
 * (action-queue registry listHref). `AdminActionCenter.tsx` 는 마운트되지 않으며
 * CUT E 마커 파일로만 남는다 — UI SSOT 로 검사하지 않는다.
 */
import { describe, expect, it } from "vitest";
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 처리 대기 줄 문구는 카탈로그 키
import { translate } from "@/lib/i18n/messages";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ARO_AC_001_SOURCE_MATRIX } from "@/lib/admin/aro-ac-001-dashboard-source-matrix";
import { withAdminReturnTo } from "@/lib/admin/admin-operation-return-context";
import {
  ADMIN_ACTION_QUEUE_CARD_CATEGORIES,
  getAdminActionQueueCategoryDef,
} from "@/lib/admin/admin-action-queue-registry";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("ARO-AC-001 Dashboard Action Center", () => {
  it("source matrix covers required operational items with deeplinks", () => {
    const items = ARO_AC_001_SOURCE_MATRIX.map((r) => r.item);
    for (const need of [
      "ORDERS",
      "SETTLEMENT",
      "COMMUNITY REPORTS",
      "POINT",
      "COIN",
      "CASH",
      "DELIVERY ADS",
      "FEED ADS",
      "POPUP",
      "PARTNER",
      "SUPPORT",
    ]) {
      expect(items).toContain(need);
    }
    for (const row of ARO_AC_001_SOURCE_MATRIX) {
      expect(row.deeplink.startsWith("/admin")).toBe(true);
      expect(row.actionable).toBe(true);
    }
  });

  it("F4 /admin mounts tab-scoped pending list from action-queue registry (not AdminActionCenter)", () => {
    const page = read("app/admin/page.tsx");
    expect(page).toContain("AdminDashboardPage");
    expect(page).not.toContain("AdminActionCenter");

    const dash = read("components/admin/dashboard/AdminDashboardPage.tsx");
    expect(dash).toContain('id="action-center"');
    expect(dash).toContain("data-admin-dashboard-pending");
    expect(dash).toContain("data-admin-pending-item");
    expect(dash).not.toContain("AdminActionCenter");

    const build = read("lib/admin/metrics/build-admin-dashboard-overview.ts");
    expect(build).toContain("ADMIN_ACTION_QUEUE_REGISTRY");
    expect(build).toContain("href: def.listHref");
  });

  it("Orders / Settlement / Community / Coin / Popup / Partner queue listHref = canonical screens", () => {
    for (const key of [
      "orders_attention",
      "settlements_actionable",
      "community_reports",
      "coin_withdrawals",
      "platform_popup_pending",
      "partner_pending",
    ] as const) {
      expect(ADMIN_ACTION_QUEUE_CARD_CATEGORIES).toContain(key);
    }
    expect(getAdminActionQueueCategoryDef("settlements_actionable").listHref).toBe(
      "/admin/store-settlements?state=review_required"
    );
    expect(getAdminActionQueueCategoryDef("community_reports").listHref).toContain("/admin/community/reports");
    expect(getAdminActionQueueCategoryDef("coin_withdrawals").listHref).toBe(
      "/admin/finance/withdrawals?status=REQUESTED"
    );
    expect(getAdminActionQueueCategoryDef("orders_attention").listHref).toContain("/admin/store-orders");
    expect(getAdminActionQueueCategoryDef("platform_popup_pending").listHref).toContain("/admin/advertising");
    expect(getAdminActionQueueCategoryDef("partner_pending").listHref).toContain("PENDING_REVIEW");
  });

  it("queue loader counts new ARO-AC-001 sources; exposes unavailable", () => {
    const q = read("lib/admin/admin-action-queue.ts");
    expect(q).not.toContain("meeting_reports");
    expect(q).toContain("orders_attention");
    expect(q).toContain("settlements_actionable");
    expect(q).toContain("coin_withdrawal_requests");
    // 감사 v3 6-1: 팝업 승인 대기 = 승인 대기 원장(popup_owner) · 사장님 이벤트 신청 칸 추가
    expect(q).toContain("ADMIN_QUEUE_LEDGER_POPUP_KIND");
    expect(q).toContain("platform_event_owner_requests");
    expect(q).toContain("PENDING_REVIEW");
    expect(q).toContain("unavailable");
    expect(q).toContain("countOutcome");
    expect(q).toContain("isMissingRelationError");
  });

  it("admin-bell returns unavailable; Finance Point/Coin/Cash stay separate cards", () => {
    expect(read("app/api/admin/admin-bell/route.ts")).toContain("unavailable");
    // 감사 v2 (2026-12-01): 묶음 「재무」 아래 줄 이름으로 구분 (캐시·포인트·코인 — 영문 지갑 이름 대신 운영 용어)
    expect(translate("ko", getAdminActionQueueCategoryDef("user_charges").titleKey)).toBe("포인트 충전 승인");
    expect(translate("ko", getAdminActionQueueCategoryDef("cash_charges").titleKey)).toBe("캐시 충전 승인");
    expect(translate("ko", getAdminActionQueueCategoryDef("coin_withdrawals").titleKey)).toBe("코인 출금 승인");
    for (const key of ["user_charges", "cash_charges", "coin_withdrawals"] as const) {
      expect(getAdminActionQueueCategoryDef(key).group).toBe("finance");
    }
    for (const key of ["user_charges", "cash_charges", "coin_withdrawals"] as const) {
      expect(ADMIN_ACTION_QUEUE_CARD_CATEGORIES).toContain(key);
    }
  });

  it("Ads and Partner are separate cards; Report ≠ Support", () => {
    for (const key of ["partner_pending", "delivery_ad_ops", "support_actionable", "community_reports"] as const) {
      expect(ADMIN_ACTION_QUEUE_CARD_CATEGORIES).toContain(key);
    }
    expect(translate("ko", getAdminActionQueueCategoryDef("partner_pending").domainKey)).toBe("파트너");
    expect(translate("ko", getAdminActionQueueCategoryDef("support_actionable").domainKey)).not.toBe(
      translate("ko", getAdminActionQueueCategoryDef("community_reports").domainKey)
    );
  });

  it("returnTo helper preserved for admin ops deep links; F4 pending uses registry listHref", () => {
    const href = withAdminReturnTo("/admin/store-settlements?settlement_status=scheduled", "/admin");
    expect(href).toContain("returnTo=%2Fadmin");
    expect(href.startsWith("/admin/store-settlements")).toBe(true);
    expect(read("lib/admin/metrics/build-admin-dashboard-overview.ts")).toContain("href: def.listHref");
  });

  it("CUT E keeps Action Center module file markers (not mounted on /admin)", () => {
    const ui = read("components/admin/dashboard/AdminActionCenter.tsx");
    expect(ui).toContain("data-admin-action-center");
    expect(ui).toContain("data-admin-control-plane");
    expect(ui).not.toContain(".insert(");
    expect(ui).not.toContain(".update(");
    expect(ui).not.toContain(".delete(");
  });
});
