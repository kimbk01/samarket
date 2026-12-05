import { describe, expect, it } from "vitest";
import {
  APP_REVIEW_MIN_ACTIVE_DAYS,
  APP_REVIEW_MIN_SESSION_MS,
  addAppReviewActiveDay,
  applyAppReviewClaimResult,
  decideAppReviewClaim,
  parseAppReviewClaimResult,
  type AppReviewDecisionInput,
} from "@/lib/app-review/app-review-policy";

const NOW = Date.parse("2026-12-06T04:00:00Z");
const FIVE_DAYS = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];

function input(over: Partial<AppReviewDecisionInput> = {}): AppReviewDecisionInput {
  return {
    pluginAvailable: true,
    storeInstall: true,
    userId: "u1",
    memo: null,
    activeDays: FIVE_DAYS,
    sessionMs: APP_REVIEW_MIN_SESSION_MS,
    nowMs: NOW,
    ...over,
  };
}

describe("앱 리뷰 요청 — 서버 선점 전 조건 (설계 §4-2)", () => {
  it("모든 조건 충족 → 선점 시도", () => {
    expect(decideAppReviewClaim(input())).toEqual({ go: true });
  });

  it("구 바이너리(플러그인 없음)·스토어 설치 아님(APK·TestFlight)·비회원 → 시도 안 함", () => {
    expect(decideAppReviewClaim(input({ pluginAvailable: false }))).toEqual({ go: false, reason: "no_plugin" });
    expect(decideAppReviewClaim(input({ storeInstall: false }))).toEqual({ go: false, reason: "not_store_install" });
    expect(decideAppReviewClaim(input({ userId: null }))).toEqual({ go: false, reason: "not_member" });
  });

  it("이 계정은 이미 끝(물음·다른 기기 기록) → 다시 시도 안 함", () => {
    expect(decideAppReviewClaim(input({ memo: { state: "done" } }))).toEqual({ go: false, reason: "account_done" });
  });

  it("가입 7일 미만으로 기다리는 중 → 그 시각 전에는 안 함, 지나면 다시 시도", () => {
    const until = NOW + 60_000;
    expect(decideAppReviewClaim(input({ memo: { state: "wait", until } }))).toEqual({ go: false, reason: "account_wait" });
    expect(decideAppReviewClaim(input({ memo: { state: "wait", until }, nowMs: until }))).toEqual({ go: true });
  });

  it(`연 날 ${APP_REVIEW_MIN_ACTIVE_DAYS}일 미만 → 안 함`, () => {
    expect(decideAppReviewClaim(input({ activeDays: FIVE_DAYS.slice(0, 4) }))).toEqual({
      go: false,
      reason: "few_active_days",
    });
  });

  it("앱을 연 지 30초 안 → 안 함", () => {
    expect(decideAppReviewClaim(input({ sessionMs: APP_REVIEW_MIN_SESSION_MS - 1 }))).toEqual({
      go: false,
      reason: "session_too_short",
    });
  });
});

describe("앱 리뷰 요청 — 사용일 기록", () => {
  it("같은 날은 한 번만, 최근 10개만 남김", () => {
    expect(addAppReviewActiveDay(["2026-12-05"], "2026-12-05")).toEqual(["2026-12-05"]);
    const many = Array.from({ length: 12 }, (_, i) => `2026-11-${String(i + 10).padStart(2, "0")}`);
    const out = addAppReviewActiveDay(many, "2026-12-06");
    expect(out).toHaveLength(10);
    expect(out[out.length - 1]).toBe("2026-12-06");
  });
});

describe("앱 리뷰 요청 — 서버 결과 → 창·기억 (계정당 1번)", () => {
  it("claimed 일 때만 시스템 창, 그 뒤 이 계정은 끝", () => {
    expect(applyAppReviewClaimResult("claimed", null, NOW)).toEqual({ showPrompt: true, memo: { state: "done" } });
  });

  it("already(다른 기기 포함)·ineligible → 창 없음, 끝", () => {
    expect(applyAppReviewClaimResult("already", null, NOW)).toEqual({ showPrompt: false, memo: { state: "done" } });
    expect(applyAppReviewClaimResult("ineligible", null, NOW)).toEqual({ showPrompt: false, memo: { state: "done" } });
  });

  it("too_new → 창 없음, 가입 7일 되는 시각까지 기다림", () => {
    const at = "2026-12-08T04:14:16.542672+00:00";
    expect(applyAppReviewClaimResult("too_new", at, NOW)).toEqual({
      showPrompt: false,
      memo: { state: "wait", until: Date.parse(at) },
    });
  });

  it("실패·알 수 없는 값 → 창 없음, 기억 안 함(다음 좋은 순간에 다시)", () => {
    expect(applyAppReviewClaimResult(null, null, NOW)).toEqual({ showPrompt: false, memo: null });
    expect(parseAppReviewClaimResult("maybe")).toBeNull();
  });
});
