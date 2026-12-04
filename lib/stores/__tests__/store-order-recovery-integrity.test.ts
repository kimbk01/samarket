import { describe, expect, it } from "vitest";
import fs from "node:fs";

describe("store order recovery integrity contract", () => {
  it("single refund head + payment failure uses apply", () => {
    const payment = fs.readFileSync("lib/stores/record-store-order-payment.ts", "utf8");
    const adminOps = fs.readFileSync("lib/stores/apply-admin-store-order-operations.ts", "utf8");
    const apply = fs.readFileSync("lib/stores/apply-store-order-status-transition.ts", "utf8");

    // 환불 머리 하나 = adminCompleteRefundStoreOrder (호출처 0 별칭 파일은 삭제 · 어드민 재감사 v2 §7)
    expect(adminOps).toContain("export async function adminCompleteRefundStoreOrder(");
    expect(fs.existsSync("lib/stores/apply-admin-store-order-refund.ts")).toBe(false);
    expect(payment).toContain('systemPurpose: "payment_failure"');
    expect(payment).toContain("applyStoreOrderStatusTransition");
    expect(adminOps).not.toContain('eventType: "cancel_approved"');
    expect(adminOps).not.toContain('eventType: "cancel_rejected"');
    expect(apply).toContain('eventType: "cancel_approved"');
    expect(apply).toContain('eventType: "cancel_rejected"');
  });
});
