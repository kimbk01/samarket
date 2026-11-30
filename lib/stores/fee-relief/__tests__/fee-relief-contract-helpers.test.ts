import { describe, expect, it } from "vitest";
import {
  feeReliefDraftToRpc,
  feeReliefErrorKey,
  feeReliefStatus,
  formatReliefEndInclusive,
  formatReliefWindow,
  manilaEndDayToExclusiveIso,
  validateFeeReliefDraft,
  type FeeReliefDraft,
} from "@/lib/stores/fee-relief/fee-relief-contract";

/** 감면 계약 도우미 — 끝 표기(끝 − 1초) · 필리핀 날짜 → 저장 끝 · 입력 검증 · 상태 (설계 §3-3) */
describe("fee relief contract helpers", () => {
  it("manilaEndDayToExclusiveIso: end day (inclusive) → next day 00:00 PHT in UTC", () => {
    expect(manilaEndDayToExclusiveIso("2027-02-28")).toBe("2027-02-28T16:00:00.000Z");
    expect(manilaEndDayToExclusiveIso("2026-12-31")).toBe("2026-12-31T16:00:00.000Z");
    expect(manilaEndDayToExclusiveIso("2026-02-31")).toBeNull();
    expect(manilaEndDayToExclusiveIso("bad")).toBeNull();
  });

  it("formatReliefEndInclusive: shows end − 1 second in PHT", () => {
    expect(formatReliefEndInclusive("2027-02-28T16:00:00.000Z")).toBe("2027-02-28 23:59:59");
    // 중지 (13:59:59 PHT 직후 끝)
    expect(formatReliefEndInclusive("2026-11-25T06:00:00.000Z")).toBe("2026-11-25 13:59:59");
    expect(formatReliefEndInclusive(null)).toBe("—");
  });

  it("formatReliefWindow: start ~ end−1s", () => {
    expect(formatReliefWindow("2026-11-30T16:00:00.000Z", "2027-02-28T16:00:00.000Z")).toBe(
      "2026-12-01 00:00:00 ~ 2027-02-28 23:59:59"
    );
  });

  const base: FeeReliefDraft = {
    nameKo: "카페 12월 인하",
    nameEn: "Cafe December cut",
    kind: "rate",
    reliefFeePercent: 3,
    scope: "category",
    categoryId: "c1",
    topicId: null,
    storeIds: [],
    startDay: "2026-12-05",
    endDay: "2026-12-31",
    reason: "year-end promo",
    isLaunchPromise: false,
  };

  // 날짜 고정 — 실제 오늘로 판정하면 시작일이 지나 시험이 저절로 깨진다 (재감사 2회차)
  const NOW = new Date("2026-11-30T04:00:00Z"); // 2026-11-30 12:00 PHT

  it("validateFeeReliefDraft: start day before today (Manila) is start_in_past; today is allowed", () => {
    expect(validateFeeReliefDraft({ ...base, startDay: "2026-11-29" }, NOW)).toBe("start_in_past");
    expect(validateFeeReliefDraft({ ...base, startDay: "2026-11-30" }, NOW)).toBeNull();
    // 2026-11-30 23:30 UTC = 12-01 07:30 PHT → 11-30 은 이미 지난 날
    expect(validateFeeReliefDraft({ ...base, startDay: "2026-11-30" }, new Date("2026-11-30T23:30:00Z"))).toBe("start_in_past");
  });

  it("validateFeeReliefDraft: accepts a valid draft and flags each bad field", () => {
    expect(validateFeeReliefDraft(base, NOW)).toBeNull();
    expect(validateFeeReliefDraft({ ...base, nameEn: " " }, NOW)).toBe("invalid_input");
    expect(validateFeeReliefDraft({ ...base, reliefFeePercent: null }, NOW)).toBe("invalid_rate");
    expect(validateFeeReliefDraft({ ...base, reliefFeePercent: 100 }, NOW)).toBe("invalid_rate");
    expect(validateFeeReliefDraft({ ...base, kind: "free", reliefFeePercent: null }, NOW)).toBeNull();
    expect(validateFeeReliefDraft({ ...base, categoryId: null }, NOW)).toBe("invalid_input");
    expect(validateFeeReliefDraft({ ...base, scope: "topic", topicId: null }, NOW)).toBe("invalid_input");
    expect(validateFeeReliefDraft({ ...base, scope: "store", storeIds: [] }, NOW)).toBe("store_not_found");
    expect(validateFeeReliefDraft({ ...base, endDay: "" }, NOW)).toBe("invalid_window");
    expect(validateFeeReliefDraft({ ...base, endDay: "2026-12-01" }, NOW)).toBe("end_before_start");
    // 하루짜리(시작일 = 종료일)는 허용
    expect(validateFeeReliefDraft({ ...base, endDay: "2026-12-05" }, NOW)).toBeNull();
    expect(validateFeeReliefDraft({ ...base, reason: "x" }, NOW)).toBe("reason_required");
  });

  it("feeReliefStatus: scheduled / active / ended / stopped / cancelled", () => {
    const r = { startsAt: "2026-12-01T00:00:00Z", endsAt: "2026-12-10T00:00:00Z", cancelledAt: null };
    expect(feeReliefStatus(r, false, new Date("2026-11-30T00:00:00Z"))).toBe("scheduled");
    expect(feeReliefStatus(r, false, new Date("2026-12-01T00:00:00Z"))).toBe("active");
    expect(feeReliefStatus(r, false, new Date("2026-12-09T23:59:59Z"))).toBe("active");
    expect(feeReliefStatus(r, false, new Date("2026-12-10T00:00:00Z"))).toBe("ended");
    expect(feeReliefStatus(r, true, new Date("2026-12-10T00:00:00Z"))).toBe("stopped");
    expect(feeReliefStatus({ ...r, cancelledAt: "2026-11-29T00:00:00Z" }, false, new Date("2026-12-05T00:00:00Z"))).toBe(
      "cancelled"
    );
  });
  it("opening promise: only free for all stores; the RPC flag follows the draft (audit 2026-11-30 F2)", () => {
    expect(validateFeeReliefDraft({ ...base, isLaunchPromise: true }, NOW)).toBe("promise_must_be_all_free");
    const ok = { ...base, kind: "free" as const, reliefFeePercent: null, scope: "all" as const, categoryId: null, isLaunchPromise: true };
    expect(validateFeeReliefDraft(ok, NOW)).toBeNull();
    expect(feeReliefDraftToRpc(ok, NOW).is_launch_promise).toBe(true);
    expect(feeReliefDraftToRpc(base, NOW).is_launch_promise).toBe(false);
  });

  it("admin create goes through the v2 entry (an old DB without it creates nothing instead of dropping the promise flag)", async () => {
    const { FEE_RELIEF_RPC } = await import("@/lib/stores/fee-relief/fee-relief-contract");
    expect(FEE_RELIEF_RPC.createV2).toBe("admin_fee_relief_create_v2");
    const { readFileSync } = await import("node:fs");
    const server = readFileSync(`${process.cwd()}/lib/stores/fee-relief/fee-relief.server.ts`, "utf8");
    expect(server).toContain("sb.rpc(FEE_RELIEF_RPC.createV2, { p: feeReliefDraftToRpc(draft)");
  });

  it("new DB error codes map to member-catalog keys", () => {
    expect(feeReliefErrorKey("promise_overlap")).toBe("fee_relief_err_promise_overlap");
    expect(feeReliefErrorKey("promise_must_be_all_free")).toBe("fee_relief_err_promise_must_be_all_free");
  });
});
