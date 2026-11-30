import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { FeeReliefRef, FeeReliefSchedule } from "@/lib/stores/fee-relief/fee-relief-contract";
import {
  feeReliefBand,
  feeReliefCardVisible,
  feeReliefCurrentUntil,
  feeReliefScheduleLines,
} from "@/lib/stores/fee-relief/fee-relief-owner-display";
import { STORE_COMMISSION_FILTER_LABEL, STORE_COMMISSION_FILTER_STATES } from "@/lib/stores/commission/store-commission-contract";
import { storeFeeReliefMessages } from "@/lib/i18n/catalog/store-fee-relief";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

function ref(p: Partial<FeeReliefRef> & { id: string; startsAt: string; endsAt: string }): FeeReliefRef {
  return { nameKo: "감면", nameEn: "Cut", kind: "free", reliefFeePercent: null, scope: "all", isLaunchPromise: false, ...p };
}

// 시안 E·F: 2026-12-03 14:05 PHT 기준 — 오픈 무료(~2027-03-01 00:00 제외) → 2% (~06-01) → 정상 7%
const launch = ref({ id: "launch", startsAt: "2026-11-30T16:00:00.000Z", endsAt: "2027-02-28T16:00:00.000Z" });
const support = ref({ id: "support", kind: "rate", reliefFeePercent: 2, scope: "store", startsAt: "2027-02-28T16:00:00.000Z", endsAt: "2027-05-31T16:00:00.000Z" });
const schedule: FeeReliefSchedule = {
  storeId: "s1",
  asOf: "2026-12-03T06:05:00.000Z",
  normalFeePercent: 7,
  normalFixedFee: 0,
  normalScope: "category",
  current: launch,
  upcoming: [
    { from: "2027-02-28T16:00:00.000Z", relief: support },
    { from: "2027-05-31T16:00:00.000Z", relief: null },
  ],
};

describe("fee relief owner display (시안 E·F)", () => {
  it("current relief runs to its own end when the next boundary is that end", () => {
    expect(feeReliefCurrentUntil(schedule)).toBe(launch.endsAt);
  });

  it("current relief ends early when another schedule starts before its end", () => {
    const s = { ...schedule, upcoming: [{ from: "2027-01-15T16:00:00.000Z", relief: support }] };
    expect(feeReliefCurrentUntil(s)).toBe("2027-01-15T16:00:00.000Z");
  });

  it("schedule lines: relief window then back to normal rate", () => {
    const lines = feeReliefScheduleLines(schedule);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ from: support.startsAt, until: support.endsAt, appliedPercent: 2 });
    expect(lines[0].relief?.id).toBe("support");
    expect(lines[1]).toMatchObject({ from: "2027-05-31T16:00:00.000Z", until: null, relief: null, appliedPercent: 7 });
  });

  it("rate relief never shows above the normal rate", () => {
    const high = ref({ id: "h", kind: "rate", reliefFeePercent: 9, startsAt: support.startsAt, endsAt: support.endsAt });
    const lines = feeReliefScheduleLines({ ...schedule, upcoming: [{ from: high.startsAt, relief: high }] });
    expect(lines[0].appliedPercent).toBe(7);
  });

  it("card hidden without current or upcoming relief", () => {
    expect(feeReliefCardVisible(null)).toBe(false);
    expect(feeReliefCardVisible({ ...schedule, current: null, upcoming: [{ from: "2027-01-01T00:00:00Z", relief: null }] })).toBe(false);
    expect(feeReliefCardVisible({ ...schedule, current: null })).toBe(true);
    expect(feeReliefCardVisible(schedule)).toBe(true);
  });

  it("band: current relief → free until its end", () => {
    const b = feeReliefBand(schedule, new Date(schedule.asOf));
    expect(b).toMatchObject({ phase: "current", until: launch.endsAt, appliedPercent: 0 });
  });

  it("band: upcoming relief shows only within 7 days of its start", () => {
    const s = { ...schedule, current: null };
    expect(feeReliefBand(s, new Date("2027-02-20T00:00:00Z"))).toBeNull();
    const soon = feeReliefBand(s, new Date("2027-02-23T00:00:00Z"));
    expect(soon).toMatchObject({ phase: "soon", from: support.startsAt, until: support.endsAt, appliedPercent: 2 });
  });

  it("band: nothing when no relief", () => {
    expect(feeReliefBand({ ...schedule, current: null, upcoming: [] })).toBeNull();
  });
});

describe("fee relief ledger UI wiring (공용 관리자·사장님 부품)", () => {
  it("relief filter states are in the contract and labelled", () => {
    for (const s of ["with_relief", "relief", "no_fee"] as const) {
      expect(STORE_COMMISSION_FILTER_STATES).toContain(s);
      expect(STORE_COMMISSION_FILTER_LABEL[s].ko).toBeTruthy();
      expect(STORE_COMMISSION_FILTER_LABEL[s].en).toBeTruthy();
    }
  });

  it("shared chips, table, detail and breakdown show relief numbers from the server only", () => {
    const parts = read("components/stores/commission/StoreCommissionLedgerParts.tsx");
    for (const s of ['"with_relief"', '"relief"', '"no_fee"']) expect(parts).toContain(s);
    expect(parts).toContain("CommissionReliefSummary");
    expect(parts).toContain("summary.netReliefMinor");
    expect(parts).toContain("fee_relief_charged_count_with_free");
    expect(parts).toContain("r.netReliefMinor");
    const table = read("components/stores/commission/StoreCommissionLedgerTable.tsx");
    expect(table).toContain("CommissionReliefBadge");
    expect(table).toContain("r.orderCreatedAt");
    expect(table).toContain("row.standardFeeMinor");
    expect(table).toContain("fee_relief_rate_applied");
    expect(table).toContain("fee_relief_name");
  });

  it("owner settlements card, home band, finance tile and owner API use the same sources", () => {
    expect(read("components/business/owner/OwnerStoreSettlementsView.tsx")).toContain("OwnerFeeReliefCard");
    expect(read("components/business/owner/OwnerStoreSettlementsView.tsx")).toContain('setLedgerState("with_relief")');
    expect(read("components/stores/owner/dashboard/OwnerOperationsDashboard.tsx")).toContain("OwnerFeeReliefBand");
    expect(read("components/business/owner/OwnerStoreFinanceView.tsx")).toContain("summary.netReliefMinor");
    const route = read("app/api/me/stores/[storeId]/fee-relief/route.ts");
    expect(route).toContain("getStoreIfOwner");
    expect(route).toContain("resolveStoreCommissionPeriod(OWNER_MONEY_DEFAULT_PERIOD");
    expect(route).toContain("migration_missing");
    expect(route).toContain("available: false");
  });

  it("wording says the relief covers orders that start cooking (charge instant), ko+en keys match", () => {
    const ko = storeFeeReliefMessages.ko as Record<string, string>;
    const en = storeFeeReliefMessages.en as Record<string, string>;
    expect(Object.keys(ko).sort()).toEqual(Object.keys(en).sort());
    expect(ko.fee_relief_card_window).toContain("조리를 시작한 주문");
    expect(en.fee_relief_card_window).toContain("start cooking");
    expect(ko.fee_relief_band_free).toContain("조리 시작 주문까지");
  });
});

describe("운영 실기 결함 1·3 (2026-11-30)", () => {
  it("정상 요율·고정액이 0 인 매장(업종 요율 없음)은 감면 카드·홈 띠를 숨긴다 — 「0% → 0% 감면 중」 금지", async () => {
    const { feeReliefBand, feeReliefCardVisible, feeReliefHasEffect } = await import("@/lib/stores/fee-relief/fee-relief-owner-display");
    const base = {
      storeId: "s",
      asOf: "2026-11-30T09:00:00Z",
      normalScope: "default",
      current: { id: "p", nameKo: "n", nameEn: "n", kind: "free" as const, reliefFeePercent: null, scope: "all" as const, startsAt: "2026-11-30T08:53:37Z", endsAt: "2027-02-28T16:00:00Z", isLaunchPromise: true },
      upcoming: [{ from: "2027-02-28T16:00:00Z", relief: null }],
    };
    const zero = { ...base, normalFeePercent: 0, normalFixedFee: 0 };
    expect(feeReliefHasEffect(zero)).toBe(false);
    expect(feeReliefCardVisible(zero)).toBe(false);
    expect(feeReliefBand(zero, new Date("2026-11-30T09:00:00Z"))).toBeNull();
    const seven = { ...base, normalFeePercent: 7, normalFixedFee: 0 };
    expect(feeReliefHasEffect(seven)).toBe(true);
    expect(feeReliefCardVisible(seven)).toBe(true);
    expect(feeReliefBand(seven, new Date("2026-11-30T09:00:00Z"))?.phase).toBe("current");
    // 정상 요율을 모르면 감면 있음으로 본다
    expect(feeReliefHasEffect({ normalFeePercent: null, normalFixedFee: null })).toBe(true);
  });

  it("시스템 사유는 문구 키로, 관리자 사유는 그대로", async () => {
    const { feeReliefSystemReason } = await import("@/lib/stores/fee-relief/fee-relief-contract");
    expect(feeReliefSystemReason("migrated from delivery_launch_settings.free_until")).toEqual({ key: "fee_relief_reason_migrated" });
    expect(feeReliefSystemReason("launch_free_store:abc")).toEqual({ key: "fee_relief_reason_store_launch" });
    expect(feeReliefSystemReason("store free until 2027-03-15")).toEqual({ key: "fee_relief_reason_store_until", vars: { date: "2027-03-15" } });
    expect(feeReliefSystemReason("covered by launch promise until 2027-02-28T16:00:00Z")).toEqual({
      key: "fee_relief_reason_covered_by_promise",
      vars: { date: "2027-02-28" },
    });
    expect(feeReliefSystemReason("카페 연말 프로모션")).toBeNull();
  });
});

describe("마무리 감사 수정 (2026-11-30 「한 번에 수정」)", () => {
  it("수수료 표기는 한 함수 — 고정 수수료를 늘 함께 적는다 (관리자 허브·사장님 카드·띠·다음 일정 공용)", async () => {
    const { feeReliefFeeLabel, feeReliefAppliedFeeLabel, feeReliefNormalFeeLabel } = await import(
      "@/lib/stores/fee-relief/fee-relief-owner-display"
    );
    expect(feeReliefFeeLabel(7, 0)).toBe("7%");
    expect(feeReliefFeeLabel(7, 10)).toBe("7% + ₱10");
    expect(feeReliefFeeLabel(0, 10)).toBe("₱10");
    expect(feeReliefFeeLabel(null, 10)).toBeNull();
    const withFixed = { normalFeePercent: 7, normalFixedFee: 10 };
    expect(feeReliefNormalFeeLabel(withFixed)).toBe("7% + ₱10");
    expect(feeReliefAppliedFeeLabel({ kind: "free", reliefFeePercent: null }, withFixed)).toBe("0%");
    // 요율 인하는 요율만 바뀌고 고정 수수료는 남는다
    expect(feeReliefAppliedFeeLabel({ kind: "rate", reliefFeePercent: 3 }, withFixed)).toBe("3% + ₱10");
    // 요율 0% + 고정 수수료 매장의 무료 = ₱0
    expect(feeReliefAppliedFeeLabel({ kind: "free", reliefFeePercent: null }, { normalFeePercent: 0, normalFixedFee: 10 })).toBe("₱0");
  });

  it("배달비 수입(퍼센트 정책)도 같은 표기에 들어가고, 그 매장은 감면 효과가 있다 (DB 판단과 같음)", async () => {
    const { feeReliefFeeLabel, feeReliefAppliedFeeLabel, feeReliefNormalFeeLabel, feeReliefHasEffect } = await import(
      "@/lib/stores/fee-relief/fee-relief-owner-display"
    );
    const part = (p: number) => `배달비 ${p}%`;
    expect(feeReliefFeeLabel(7, 10, 5, part)).toBe("7% + ₱10 + 배달비 5%");
    expect(feeReliefFeeLabel(0, 0, 5, part)).toBe("배달비 5%");
    // 문구 함수가 없어도 빈 표기는 아니다
    expect(feeReliefFeeLabel(0, 0, 5)).toBe("0%");
    const deliveryOnly = { normalFeePercent: 0, normalFixedFee: 0, normalDeliveryFeePercent: 5 };
    expect(feeReliefHasEffect(deliveryOnly)).toBe(true);
    expect(feeReliefNormalFeeLabel(deliveryOnly, part)).toBe("배달비 5%");
    expect(feeReliefAppliedFeeLabel({ kind: "free", reliefFeePercent: null }, deliveryOnly, part)).toBe("0%");
    // 요율 인하는 배달비 수입을 그대로 둔다 (부과 산식과 같음)
    expect(feeReliefAppliedFeeLabel({ kind: "rate", reliefFeePercent: 3 }, { normalFeePercent: 7, normalFixedFee: 0, normalDeliveryFeePercent: 5 }, part)).toBe(
      "3% + 배달비 5%"
    );
  });

  it("다음 일정·띠는 같은 표기(appliedFee)를 싣는다", () => {
    const fixed = { ...schedule, normalFixedFee: 10 };
    const lines = feeReliefScheduleLines(fixed);
    expect(lines[0].appliedFee).toBe("2% + ₱10");
    expect(lines[1].appliedFee).toBe("7% + ₱10");
    expect(feeReliefBand(fixed, new Date(schedule.asOf))?.appliedFee).toBe("0%");
  });

  it("화면은 같은 표기 함수만 쓰고 요율 숫자를 직접 붙이지 않는다", () => {
    const hub = read("components/admin/business/AdminStoreHubSummaryCards.tsx");
    expect(hub).toContain("feeReliefNormalFeeLabel(fs, deliveryPart)");
    expect(hub).toContain("feeReliefAppliedFeeLabel(fs.current, fs, deliveryPart)");
    expect(hub).not.toContain("admin_fin_cons_hub_rate_relief_fixed");
    const card = read("components/business/owner/OwnerFeeReliefCard.tsx");
    expect(card).toContain("feeReliefAppliedFeeLabel(cur, schedule, deliveryPart)");
    expect(card).toContain('"fee_relief_card_fee"');
    const band = read("components/stores/owner/dashboard/OwnerFeeReliefBand.tsx");
    expect(band).toContain("band.appliedFee");
    const ko = storeFeeReliefMessages.ko as Record<string, string>;
    for (const k of ["fee_relief_card_fee", "fee_relief_next_relief", "fee_relief_next_normal", "fee_relief_band_rate", "fee_relief_band_soon_rate"]) {
      expect(ko[k], k).toContain("{fee}");
      expect(ko[k], k).not.toContain("{pct}");
    }
  });

  it("홈 띠는 일정만 읽는다(?part=schedule — 합계 DB 호출 없음), 정산 카드는 실패하면 안내와 [다시 시도]", () => {
    expect(read("components/stores/owner/dashboard/OwnerFeeReliefBand.tsx")).toContain('useOwnerFeeRelief(storeId, "schedule")');
    const route = read("app/api/me/stores/[storeId]/fee-relief/route.ts");
    expect(route).toContain('get("part") === "schedule"');
    expect(route).toMatch(/scheduleOnly\s*\?\s*Promise\.resolve\(null\)/);
    const card = read("components/business/owner/OwnerFeeReliefCard.tsx");
    expect(card).toContain("setFailed(true)");
    expect(card).toContain("OwnerFeeReliefLoadFailed");
    const view = read("components/business/owner/OwnerStoreSettlementsView.tsx");
    expect(view).toContain("feeReliefState.failed");
    expect(view).toContain("feeReliefState.retry");
  });
});
