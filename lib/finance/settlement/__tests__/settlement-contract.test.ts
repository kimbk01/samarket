import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  settlementQueueHref,
  clampSettlementLimit,
  clampSettlementOffset,
  formatSettlementInt,
  formatSettlementPhp,
  formatSettlementPhp2,
  isOrderAmountMismatch,
  isSandboxPointCharge,
  isTestStoreKind,
  SETTLEMENT_QUEUE_ITEMS,
  orderCheckBadges,
  orderExpectedPayment,
  orderFeeBasePhp,
  orderFeeStandard7Php,
  orderStoreFinalPhp,
  parseSettlementDay,
  parseSettlementIncludeTest,
  parseSettlementUnit,
  pointLedgerSettlementCategory,
  presetOfRange,
  queueItemAmount,
  settlementActionAmount,
  settlementActionPermission,
  settlementActionSide,
  settlementActionUnit,
  settlementBucketLabel,
  settlementBucketRange,
  settlementPresetRange,
  settlementQuery,
  storeAggFinalPhp,
  storeFinalPhp,
  storeNetFeePhp,
  sumRealPointCharges,
  weekStartMonday,
  type StoreOrderFact,
} from "@/lib/finance/settlement/settlement-contract";

const WD = ["일", "월", "화", "수", "목", "금", "토"];

function fact(over: Partial<StoreOrderFact> = {}): StoreOrderFact {
  return {
    order_id: "00000000-0000-0000-0000-000000000001",
    order_no: "SO1",
    store_id: "00000000-0000-0000-0000-0000000000aa",
    created_at: "2026-12-01T02:00:00Z",
    order_status: "completed",
    payment_method: "cod",
    total_amount: 1000,
    delivery_fee: 50,
    store_coupon: 100,
    platform_coupon: 40,
    gift_order: 300,
    payment: 610,
    gift_used: 300,
    gift_fee: 30,
    gift_net: 270,
    gift_reversed_amount: 0,
    gift_reversed: false,
    coupon_record: true,
    coupon_amount: 140,
    coupon_reversed: false,
    has_fee: true,
    fee_standard_minor: 6600,
    fee_relief_minor: 0,
    fee_charged_minor: 6600,
    fee_refund_minor: 0,
    fee_outstanding_minor: 0,
    mismatch: false,
    ...over,
  };
}

describe("결제·정산 — 기간·묶음 (필리핀 날짜)", () => {
  it("단위·날짜 파싱", () => {
    expect(parseSettlementUnit("week")).toBe("week");
    expect(parseSettlementUnit("MONTH")).toBe("month");
    // 기본 묶음 = 월 (시안 S.unit = "m")
    expect(parseSettlementUnit("year")).toBe("month");
    expect(parseSettlementUnit(null)).toBe("month");
    expect(parseSettlementIncludeTest("1")).toBe(true);
    expect(parseSettlementIncludeTest("true")).toBe(false);
    expect(parseSettlementIncludeTest(null)).toBe(false);
    expect(parseSettlementDay("2026-12-01")).toBe("2026-12-01");
    expect(parseSettlementDay("2026-02-30")).toBeNull();
    expect(parseSettlementDay("2026-1-01")).toBeNull();
    expect(clampSettlementLimit("500", 31)).toBe(200);
    expect(clampSettlementLimit(null, 31)).toBe(31);
    expect(clampSettlementOffset("-4")).toBe(0);
  });

  it("이번 달·지난달 = 마닐라 달력 (UTC 11-30 17:00 = PHT 12-01 01:00)", () => {
    const now = new Date("2026-11-30T17:00:00Z");
    expect(settlementPresetRange("this_month", now)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(settlementPresetRange("last_month", now)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(settlementPresetRange("last_month", new Date("2027-01-05T00:00:00Z"))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(settlementPresetRange("all", now)).toEqual({ from: null, to: null });
    expect(presetOfRange({ from: "2026-12-01", to: "2026-12-31" }, now)).toBe("this_month");
    expect(presetOfRange({ from: "2026-12-02", to: "2026-12-31" }, now)).toBeNull();
  });

  it("묶음 범위·이름 — 주는 월요일 시작, 달은 말일까지", () => {
    expect(weekStartMonday("2026-12-06")).toBe("2026-11-30"); // 일요일 → 그 주 월요일
    expect(weekStartMonday("2026-11-30")).toBe("2026-11-30");
    expect(settlementBucketRange("2026-11-30", "week")).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(settlementBucketRange("2028-02-01", "month")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(settlementBucketRange("2026-12-01", "day")).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(settlementBucketLabel("2026-12-01", "day", WD)).toBe("12-01 (화)");
    expect(settlementBucketLabel("2026-11-30", "week", WD)).toBe("11-30 ~ 12-06");
    expect(settlementBucketLabel("2026-12-01", "month", WD)).toBe("2026-12");
  });

  it("API 쿼리 — 빈 값은 뺀다", () => {
    expect(settlementQuery({ view: "summary", from: null, to: "2026-12-31", active: true, q: "" })).toBe(
      "view=summary&to=2026-12-31&active=1"
    );
  });
});

describe("결제·정산 — 회원", () => {
  it("포인트 원장 → 장부 칸 (DB admin_finance_point_category 와 같은 순서)", () => {
    expect(pointLedgerSettlementCategory("charge", "point_charge")).toBe("charge");
    expect(pointLedgerSettlementCategory("admin_credit", "admin_manual")).toBe("admin");
    expect(pointLedgerSettlementCategory("admin_adjust", "")).toBe("admin");
    expect(pointLedgerSettlementCategory("reward", "community_reward")).toBe("reward");
    expect(pointLedgerSettlementCategory("spend", "community_reclaim")).toBe("reclaim");
    expect(pointLedgerSettlementCategory("spend", "gift_certificate_purchase")).toBe("gift");
    expect(pointLedgerSettlementCategory("ad_hold", "promotion_order")).toBe("promotion");
    expect(pointLedgerSettlementCategory("ad_purchase", "feed_ad_request")).toBe("ad");
    expect(pointLedgerSettlementCategory("ad_charge", "x")).toBe("ad");
    expect(pointLedgerSettlementCategory("refund", "store_order")).toBe("other");
  });

  it("Apple Sandbox 충전은 「충전 받은 금액」에서 뺀다", () => {
    expect(isSandboxPointCharge("apple_iap_sandbox")).toBe(true);
    expect(isSandboxPointCharge("apple_iap", "apple-sandbox:2000000")).toBe(true);
    expect(isSandboxPointCharge("apple_iap", "apple:2000000")).toBe(false);
    expect(isSandboxPointCharge("bank_transfer")).toBe(false);
    expect(
      sumRealPointCharges([
        { payment_amount: 1000, payment_method: "bank_transfer", request_status: "approved" },
        { payment_amount: 10000, payment_method: "apple_iap_sandbox", request_status: "approved" },
        { payment_amount: 500, payment_method: "bank_transfer", request_status: "pending" },
      ])
    ).toEqual({ realPhp: 1000, realCount: 1, sandboxPhp: 10000 });
  });
});

describe("결제·정산 — 매장 금액 공식 (계약 계산 사례)", () => {
  it("매장 최종 = 매출 + 상품권 순액 + 플랫폼 쿠폰 − (부과 − 환급) — 610 + 270 + 40 − 66 = 854", () => {
    expect(storeFinalPhp({ sales: 610, giftNet: 270, platformCoupon: 40, feeChargedMinor: 6600, feeRefundMinor: 0 })).toBe(854);
    expect(storeFinalPhp({ sales: 610, giftNet: 270, platformCoupon: 40, feeChargedMinor: 6650, feeRefundMinor: 2000 })).toBe(873.5);
    expect(orderStoreFinalPhp(fact())).toBe(854);
    expect(orderStoreFinalPhp(fact({ order_status: "cancelled" }))).toBeNull();
    expect(
      storeAggFinalPhp({ sales: 610, gift_net: 270, platform_coupon: 40, fee_charged_minor: 6600, fee_refund_minor: 600 })
    ).toBe(860);
    expect(storeNetFeePhp({ fee_charged_minor: 6650, fee_refund_minor: 50 })).toBe(66);
  });

  it("판매 수수료 기준액 = 고객 결제 + 상품권 + 플랫폼 쿠폰 (950)", () => {
    expect(orderFeeBasePhp(fact())).toBe(950);
  });

  it("금액 불일치 = 상품 + 배달비 − 쿠폰 − 상품권 ≠ 고객 결제", () => {
    expect(orderExpectedPayment(fact())).toBe(610);
    expect(isOrderAmountMismatch(fact())).toBe(false);
    expect(isOrderAmountMismatch(fact({ payment: 600 }))).toBe(true);
    // 환불 뒤 주문 상품권 칸 0 → 되돌린 사용 금액으로 계산 (감사 S6)
    expect(isOrderAmountMismatch(fact({ gift_order: 0, gift_used: 0, gift_reversed: true, gift_reversed_amount: 300 }))).toBe(false);
    expect(isOrderAmountMismatch(fact({ gift_order: 0, gift_used: 0, gift_reversed: false, gift_reversed_amount: 0 }))).toBe(true);
  });

  it("주문 확인 표시 — 금액 불일치 · 쿠폰 기록 없음 · 상품권 되돌림", () => {
    expect(orderCheckBadges(fact())).toEqual([]);
    expect(orderCheckBadges(fact({ payment: 600, coupon_record: false, fee_standard_minor: 6500 }))).toEqual([
      "mismatch",
      "no_coupon_record",
    ]);
    expect(orderCheckBadges(fact({ gift_reversed: true, gift_reversed_amount: 300, gift_order: 300 }))).toEqual(["gift_reversed"]);
    expect(
      orderCheckBadges(fact({ store_coupon: 0, platform_coupon: 0, payment: 750, coupon_reversed: true, fee_standard_minor: 7300 }))
    ).toEqual(["coupon_reversed", "coupon_zero_on_order"]);
  });

  it("정상 수수료 ≠ 7% 표시 — min(기준액, floor(기준액 × 7%)) 와 다를 때만 (수수료 기록 있는 주문)", () => {
    expect(orderFeeStandard7Php(fact())).toBe(66);
    expect(orderFeeStandard7Php(fact({ payment: 999, gift_order: 0, platform_coupon: 0 }))).toBe(69);
    expect(orderCheckBadges(fact({ fee_standard_minor: 3500 }))).toEqual(["fee_not_standard"]);
    expect(orderCheckBadges(fact({ fee_standard_minor: 3500, has_fee: false }))).toEqual([]);
  });
});

describe("결제·정산 — 처리 대기 · 관리자 조치 · 표시", () => {
  it("처리 대기 금액: 센타보 칸은 PHP 로", () => {
    const counts = {
      point_charge: { count: 2, amount: 2000 },
      cash_charge: { count: 1, amount_minor: 1234550 },
      coin_withdrawal: { count: 1, amount: 5 },
      gift_payout: { count: 1, amount: 8800 },
      fee_review: { count: 0, amount_minor: 0 },
      platform_coupon: { count: 1, amount: 40 },
    };
    expect(queueItemAmount(counts, "cash_charge")).toEqual({ count: 1, amount: 12345.5 });
    expect(queueItemAmount(counts, "gift_payout")).toEqual({ count: 1, amount: 8800 });
    expect(queueItemAmount(null, "point_charge")).toEqual({ count: 0, amount: 0 });
  });

  it("처리 대기 줄은 실제 어드민 라우트로 간다", () => {
    const src = readFileSync(path.join(process.cwd(), "lib/finance/settlement/settlement-contract.ts"), "utf8");
    for (const route of [
      "app/admin/point-charges/page.tsx",
      "app/admin/delivery-ads/cash-charges/page.tsx",
      "app/admin/finance/withdrawals/page.tsx",
      "app/admin/gift-certificates/page.tsx",
      "app/admin/store-settlements/page.tsx",
    ]) {
      expect(() => readFileSync(path.join(process.cwd(), route))).not.toThrow();
    }
    // 재감사 v2 §3: 처리 대기 줄 주소 = 처리 대기 등록부 listHref (손으로 적지 않음)
    expect(src).toContain("ADMIN_ACTION_QUEUE_REGISTRY");
    expect(settlementQueueHref("fee_review")).toBe("/admin/store-settlements?tab=review");
    expect(settlementQueueHref("gift_payout")).toBe("/admin/gift-certificates?tab=ledger&ledger=settlement");
  });

  it("감사 기록 금액: *_minor 는 센타보 → PHP, 포인트 조치는 회원 쪽", () => {
    expect(settlementActionAmount({ amount: "-13997", amount_key: "amount" })).toEqual({ value: -13997, decimals: false });
    expect(settlementActionAmount({ amount: "250050", amount_key: "amount_minor" })).toEqual({ value: 2500.5, decimals: true });
    expect(settlementActionAmount({ amount: null, amount_key: null })).toBeNull();
    expect(settlementActionSide("admin_point_credit", "user_points")).toBe("member");
    expect(settlementActionSide("approve", "point_charge_request")).toBe("member");
    expect(settlementActionSide("business_cash_charge.approve", "business_cash_charge_request")).toBe("store");
  });

  it("관리자 조치 권한·금액 단위 — 처리 API 의 권한 확인과 같음", () => {
    expect(settlementActionPermission("admin_point_credit", "user_points")).toBe("point");
    expect(settlementActionPermission("approve", "point_charge_request")).toBe("point");
    expect(settlementActionPermission("business_cash.admin_adjust", "store")).toBe("master");
    expect(settlementActionPermission("store_commission.refund_approve", "store_sale_fee_obligation")).toBe("master");
    expect(settlementActionPermission("business_cash_charge.approve", "business_cash_charge_request")).toBe("business");
    expect(settlementActionPermission("coin_withdrawal.reject", "coin_withdrawal_request")).toBe("business");
    expect(settlementActionUnit("admin_point_debit", "user_points")).toBe("P");
    expect(settlementActionUnit("store_coin.admin_adjust", "store")).toBe("Coin");
    expect(settlementActionUnit("business_cash.admin_adjust", "store")).toBe("PHP");
    const perms = Object.fromEntries(SETTLEMENT_QUEUE_ITEMS.map((i) => [i.key, i.permission]));
    expect(perms).toEqual({
      point_charge: "point",
      cash_charge: "business",
      coin_withdrawal: "business",
      gift_payout: "business",
      fee_review: "master",
      platform_coupon: "business",
    });
  });

  it("시험 매장 = store_kind legacy_test (DB 20271202150000 과 같은 조건)", () => {
    expect(isTestStoreKind("legacy_test")).toBe(true);
    expect(isTestStoreKind("sample")).toBe(false);
    expect(isTestStoreKind("real")).toBe(false);
    expect(isTestStoreKind(null)).toBe(false);
    const sql = readFileSync(
      path.join(process.cwd(), "supabase/migrations/20271202150000_admin_finance_settlement_test_balance.sql"),
      "utf8"
    );
    expect(sql).toContain("s.store_kind <> 'legacy_test'");
    expect(sql).toContain("public.business_cash_accounts");
    expect(sql).toContain("public.store_economic_point_accounts");
    expect(sql).not.toMatch(/\b(insert|update|delete)\s+(into|from)?\s*public\./i);
  });

  it("표시에는 ₱ 기호가 없고, 수수료는 소수 2자리 고정", () => {
    expect(formatSettlementPhp(3239434)).toBe("3,239,434");
    // 소수점 없이 표시 (Owner 2026-12-02) — 0.5 는 0 에서 먼 쪽
    expect(formatSettlementPhp(12.5)).toBe("13");
    expect(formatSettlementPhp(10.85)).toBe("11");
    expect(formatSettlementPhp2(66)).toBe("66");
    expect(formatSettlementPhp2(-0.5)).toBe("−1");
    expect(formatSettlementPhp2(-0.4)).toBe("0");
    expect(formatSettlementPhp2(1234.49)).toBe("1,234");
    expect(formatSettlementInt(1200, { signed: true })).toBe("+1,200");
    expect(formatSettlementInt(-908972)).toBe("−908,972");
    for (const s of [formatSettlementPhp(1), formatSettlementPhp2(1), formatSettlementInt(1)]) expect(s).not.toContain("₱");
  });

  it("화면 문구에 「돈」을 쓰지 않는다 · 단위는 제목에만", async () => {
    const { adminFinanceSettlementMessages } = await import("@/lib/i18n/catalog/admin-finance-settlement");
    for (const v of Object.values(adminFinanceSettlementMessages.ko)) {
      expect(v).not.toMatch(/돈/);
      expect(v).not.toContain("₱");
    }
    for (const v of Object.values(adminFinanceSettlementMessages.en)) expect(v).not.toContain("₱");
  });
});
