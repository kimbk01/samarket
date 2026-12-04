import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

function read(rel: string) {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

describe("ARO-OPS-UX-002-B4 common finance control plane", () => {
  it("옛 재무 관제 읽기 모델·API 는 부르는 화면이 없어 삭제됐다 (재감사 v2 §7 · 2026-12-04)", () => {
    expect(existsSync(resolve(process.cwd(), "lib/admin/finance-control-plane/load-finance-control-plane.ts"))).toBe(false);
    expect(existsSync(resolve(process.cwd(), "app/api/admin/finance-control-plane/route.ts"))).toBe(false);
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
});
