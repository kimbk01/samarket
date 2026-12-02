/**
 * CUT B — Finance SSOT + operation UX contract.
 * Gate companion: authority stays on CUT A + currency SSOT.
 */

import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  adminCashTopUpQueueHref,
  adminStorePointChargeFocusHref,
} from "@/lib/admin/admin-point-charge-deeplink";
import { CASH_AUTHORITY } from "@/lib/admin/admin-real-operation-cut-a-authority-hard-lock";
import { isCurrencySaleRecognitionLive } from "@/lib/currency/currency-cutover-flags";
import { platformPopupOwnerPaymentStatusLabel } from "@/lib/platform-popup/popup-product-labels";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("CUT B Finance SSOT + operation UX", () => {
  it("keeps Cash product name while DB ids stay business_cash_*", () => {
    expect(CASH_AUTHORITY.productName).toBe("Cash");
    expect(CASH_AUTHORITY.balanceTable).toBe("business_cash_accounts");
    expect(CASH_AUTHORITY.legacyUiAlias).toBe("Business Cash");
  });

  it("wires Cash top-up queue to canonical business-cash-charges API", () => {
    const page = read("components/admin/stores/AdminDeliveryAdCashChargeQueuePage.tsx");
    expect(page).toContain("/api/admin/business-cash-charges");
    expect(page).toContain('op: "approve" | "reject"');
    // Confirm-first: CTA opens the single confirm engine; mutation runs only on confirm.
    expect(page).toContain('requestConfirm({ id: r.id, op: "approve" })');
    expect(page).toContain('requestConfirm({ id: r.id, op: "reject" })');
    // DEF-30 / R2: approve (moneyApprove L2) and reject (L2) send the typed reason from the confirm dialog.
    expect(page).toContain("void act(id, op, reason)");
    expect(page).toContain("confirmAdminAction");
    expect(page).not.toMatch(
      /delivery-ads\/business-cash\/charge-requests\/\$\{encodeURIComponent\(id\)\}/
    );
    expect(page).toContain('data-admin-cash-charges-canonical="1"');
  });

  it("routes legacy store-point focus to archive; Cash queue is canonical", () => {
    expect(adminStorePointChargeFocusHref("x")).toBe("/admin/store-point-ledger?request=x");
    expect(adminCashTopUpQueueHref()).toBe("/admin/delivery-ads/cash-charges");
    // 감사 v3 (2026-12-02): DashboardUrgentBlock 삭제 — 캐시 충전 대기 링크는 처리 대기 레지스트리 한 곳
    expect(read("lib/admin/admin-action-queue-registry.ts")).toContain("DELIVERY_AD_ADMIN_ROUTES.cashCharges");
  });

  it("finance hub 처리 대기 탭 = 포인트 충전·Cash 충전·Coin 출금·상품권·수수료 환급·플랫폼 쿠폰 (2026-12-02 · 옛 Control Plane 대체)", () => {
    // 지금 허브 = AdminFinanceSettlementView (옛 AdminFinanceHubView·AdminFinanceControlPlane 삭제)
    expect(existsSync(join(process.cwd(), "components/admin/finance/AdminFinanceControlPlane.tsx"))).toBe(false);
    const sql = read("supabase/migrations/20271202140000_admin_finance_settlement_rpcs.sql");
    expect(sql).toContain("point_charge_requests");
    expect(sql).toContain("business_cash_charge_requests");
    expect(sql).toContain("coin_withdrawal_requests");
    expect(sql).toContain("store_platform_payable_page");
    const loader = read("lib/admin/finance-control-plane/load-finance-control-plane.ts");
    expect(loader).toContain("point_charge_requests");
    expect(loader).toContain("business_cash_charge_requests");
    expect(loader).toContain("coin_withdrawal_requests");
    expect(loader).toContain("store_settlements");
    expect(loader).not.toMatch(/\.(insert|update|delete|upsert)\(/);
  });

  it("removes product-facing Business Cash copy from popup labels", () => {
    expect(platformPopupOwnerPaymentStatusLabel("funded", "ko")).toBe("Cash 결제됨");
    expect(platformPopupOwnerPaymentStatusLabel("funded", "en")).toBe("Cash paid");
    expect(read("lib/i18n/catalog/platform-popup-owner.ts")).not.toMatch(/Business Cash/);
    expect(read("components/admin/platform-popup/AdminPlatformPopupRequestDetailWorkspace.tsx")).not.toMatch(
      />Business Cash</
    );
  });

  it("does not claim Production sale-recognition LIVE from code default", () => {
    // Env may be unset in unit runners — code default is OFF; Production env = NOT_PROVEN.
    expect(typeof isCurrencySaleRecognitionLive()).toBe("boolean");
    const flags = read("lib/currency/currency-cutover-flags.ts");
    expect(flags).toContain("DIBAY_CURRENCY_SALE_RECOGNITION_LIVE");
  });

  it("Delivery Ads funding panel states Cash-only payment", () => {
    const detail = read("components/admin/stores/AdminDeliveryAdDetailWorkspace.tsx");
    expect(detail).toMatch(/Cash|cash/);
    expect(detail).not.toMatch(/Business Cash \(AST-005\)/);
  });
});
