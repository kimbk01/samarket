import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

function read(rel: string) {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

describe("ARO-OPS-UX-002-B4 common finance control plane", () => {
  it("read-model + API exist without new finance DB/mutation", () => {
    expect(existsSync(resolve(process.cwd(), "lib/admin/finance-control-plane/load-finance-control-plane.ts"))).toBe(
      true
    );
    expect(existsSync(resolve(process.cwd(), "app/api/admin/finance-control-plane/route.ts"))).toBe(true);

    const loader = read("lib/admin/finance-control-plane/load-finance-control-plane.ts");
    expect(loader).toContain("point_charge_requests");
    expect(loader).toContain("business_cash_ledger");
    expect(loader).toContain("store_economic_point_ledger");
    expect(loader).toContain("store_sale_fee_obligations");
    expect(loader).toContain("businessCcFinancialStatementHref");
    expect(loader).not.toMatch(/\.(insert|update|delete|upsert)\(/);
    expect(loader).not.toMatch(/CREATE TABLE/i);
  });

  it("finance hub (/admin/finance) = 결제·정산 한 화면 — 처리 대기 탭이 옛 Control Plane 구역을 대신한다 (2026-12-02)", () => {
    // 옛 허브(AdminFinanceHubView + AdminFinanceControlPlane)는 시안 admin-finance-settlement-mockup-2026-12-01 로 교체·삭제
    expect(read("app/admin/finance/page.tsx")).toContain("AdminFinanceSettlementView");
    expect(existsSync(resolve(process.cwd(), "components/finance/AdminFinanceHubView.tsx"))).toBe(false);
    expect(existsSync(resolve(process.cwd(), "components/admin/finance/AdminFinanceControlPlane.tsx"))).toBe(false);
    const view = read("components/admin/finance/settlement/AdminFinanceSettlementView.tsx");
    expect(view).toContain("SettlementQueuePanel");
    // 예전 처리 대기 링크(#action-required)는 처리 대기 탭으로 연다
    expect(view).toContain('"#action-required"');
  });

  it("F4 dashboard + Delivery deep-link to finance control plane", () => {
    // Runtime SSOT = dashboard tab shortcuts / pending registry — not unmounted AdminActionCenter.
    expect(read("lib/admin/metrics/registry.ts")).toContain('/admin/finance#action-required');
    const delivery = read("lib/admin/domain-dashboard/load-delivery-domain-dashboard.ts");
    expect(delivery).toContain('/admin/finance#action-required');
    expect(delivery).toContain('id: "store_financial_statement"');
    expect(delivery).toContain('href: "/admin/finance"');
  });

  it("keeps Point/Coin/Cash/Settlement as separate queue owners", () => {
    const loader = read("lib/admin/finance-control-plane/load-finance-control-plane.ts");
    expect(loader).toContain('currency: "POINT"');
    expect(loader).toContain('currency: "COIN"');
    expect(loader).toContain('currency: "CASH"');
    expect(loader).toContain('currency: "PHP_SETTLEMENT"');
  });
});
