import { describe, expect, it } from "vitest";
import {
  APP_REVIEW_ALREADY_WAIT_MS,
  APP_REVIEW_FAILURE_WAIT_MS,
  APP_REVIEW_INELIGIBLE_WAIT_MS,
  APP_REVIEW_MIN_ACTIVE_DAYS,
  APP_REVIEW_MIN_SESSION_MS,
  APP_REVIEW_MOMENT_KINDS,
  APP_REVIEW_RECENT_WAIT_MS,
  addAppReviewActiveDay,
  applyAppReviewClaimResult,
  decideAppReviewClaim,
  isAppReviewReleaseFinal,
  isAppReviewToken,
  parseAppReviewClaimResult,
  parseAppReviewReleaseResult,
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
    deviceRecentlyLaunched: false,
    deviceWaitUntil: null,
    nativeBusy: false,
    activeDays: FIVE_DAYS,
    sessionMs: APP_REVIEW_MIN_SESSION_MS,
    nowMs: NOW,
    ...over,
  };
}

describe("앱 리뷰 요청 — 서버 선점 전 조건 (설계 §10)", () => {
  it("모든 조건 충족 → 선점 시도", () => {
    expect(decideAppReviewClaim(input())).toEqual({ go: true });
  });

  it("구 바이너리·스토어 설치 아님·비회원 → 시도 안 함", () => {
    expect(decideAppReviewClaim(input({ pluginAvailable: false }))).toEqual({ go: false, reason: "no_plugin" });
    expect(decideAppReviewClaim(input({ storeInstall: false }))).toEqual({ go: false, reason: "not_store_install" });
    expect(decideAppReviewClaim(input({ userId: null }))).toEqual({ go: false, reason: "not_member" });
  });

  it("이 계정은 끝 → 시도 안 함 / 기다림은 그 시각 전에만 막음", () => {
    expect(decideAppReviewClaim(input({ memo: { state: "done" } }))).toEqual({ go: false, reason: "account_done" });
    const until = NOW + 60_000;
    expect(decideAppReviewClaim(input({ memo: { state: "wait", until } }))).toEqual({ go: false, reason: "account_wait" });
    expect(decideAppReviewClaim(input({ memo: { state: "wait", until }, nowMs: until }))).toEqual({ go: true });
  });

  it("이 기기가 1년 안에 띄움(다른 계정) → 선점 안 함 (스토어 한도로 기회를 버리지 않게)", () => {
    expect(decideAppReviewClaim(input({ deviceRecentlyLaunched: true }))).toEqual({ go: false, reason: "device_recent" });
  });

  it("폰이 통화·벨 중 → 선점 안 함 / 바쁨 기다림 중 → 안 함, 지나면 다시", () => {
    expect(decideAppReviewClaim(input({ nativeBusy: true }))).toEqual({ go: false, reason: "native_busy" });
    expect(decideAppReviewClaim(input({ deviceWaitUntil: NOW + 1 }))).toEqual({ go: false, reason: "device_wait" });
    expect(decideAppReviewClaim(input({ deviceWaitUntil: NOW }))).toEqual({ go: true });
  });

  it(`연 날 ${APP_REVIEW_MIN_ACTIVE_DAYS}일 미만 · 앱 연 지 30초 안 → 안 함`, () => {
    expect(decideAppReviewClaim(input({ activeDays: FIVE_DAYS.slice(0, 4) }))).toEqual({
      go: false,
      reason: "few_active_days",
    });
    expect(decideAppReviewClaim(input({ sessionMs: APP_REVIEW_MIN_SESSION_MS - 1 }))).toEqual({
      go: false,
      reason: "session_too_short",
    });
  });

  it("좋은 순간에 구매 확정 없음 (바로 다음이 거래 후기 쓰기라 흐름을 끊음)", () => {
    expect(APP_REVIEW_MOMENT_KINDS).toEqual(["lounge_post", "store_review", "trade_rating", "friend_accept"]);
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

describe("앱 리뷰 요청 — 서버 결과 → 창·기억·진행 중 (계정당 1번)", () => {
  it("claimed 일 때만 창, 진행 중은 띄운 뒤 지움(여기서는 남김)", () => {
    expect(applyAppReviewClaimResult("claimed", null, NOW)).toEqual({
      showPrompt: true,
      memo: { state: "done" },
      clearPending: false,
    });
  });

  it("recent(다른 기기 선점 중) → 25시간 기다림, 진행 중 지움", () => {
    const at = new Date(NOW + 3_600_000).toISOString();
    expect(applyAppReviewClaimResult("recent", at, NOW)).toEqual({
      showPrompt: false,
      memo: { state: "wait", until: Date.parse(at) },
      clearPending: true,
    });
    expect(applyAppReviewClaimResult("recent", null, NOW).memo).toEqual({ state: "wait", until: NOW + APP_REVIEW_RECENT_WAIT_MS });
  });

  it("already → 영구 끝이 아니라 30일 뒤 한 번 더 확인 (그 기기가 되돌렸을 수 있음)", () => {
    expect(applyAppReviewClaimResult("already", null, NOW)).toEqual({
      showPrompt: false,
      memo: { state: "wait", until: NOW + APP_REVIEW_ALREADY_WAIT_MS },
      clearPending: true,
    });
  });

  it("ineligible(탈퇴 신청 등) → 7일 뒤 다시 확인 (취소한 회원을 놓치지 않음)", () => {
    expect(applyAppReviewClaimResult("ineligible", null, NOW).memo).toEqual({
      state: "wait",
      until: NOW + APP_REVIEW_INELIGIBLE_WAIT_MS,
    });
  });

  it("too_new → 가입 7일 되는 시각까지", () => {
    const at = "2026-12-08T04:14:16.542672+00:00";
    expect(applyAppReviewClaimResult("too_new", at, NOW).memo).toEqual({ state: "wait", until: Date.parse(at) });
  });

  it("결과 모름(네트워크·시간 초과·5xx) → 24시간 기다림 + 진행 중 남김 (서버가 기록했을 수 있어 복구가 되돌림)", () => {
    expect(applyAppReviewClaimResult(null, null, NOW)).toEqual({
      showPrompt: false,
      memo: { state: "wait", until: NOW + APP_REVIEW_FAILURE_WAIT_MS },
      clearPending: false,
    });
    expect(parseAppReviewClaimResult("maybe")).toBeNull();
  });
});

describe("앱 리뷰 요청 — 되돌림 결과", () => {
  it("released·not_found·invalid·400 은 끝, 401·403(로그인 만료)·네트워크·5xx 는 다시", () => {
    expect(isAppReviewReleaseFinal(200, "released")).toBe(true);
    expect(isAppReviewReleaseFinal(200, "not_found")).toBe(true);
    expect(isAppReviewReleaseFinal(401, null)).toBe(false);
    expect(isAppReviewReleaseFinal(403, null)).toBe(false);
    expect(isAppReviewReleaseFinal(400, null)).toBe(true);
    expect(isAppReviewReleaseFinal(500, null)).toBe(false);
    expect(isAppReviewReleaseFinal(null, null)).toBe(false);
    expect(parseAppReviewReleaseResult("x")).toBeNull();
  });

  it("토큰은 uuid 만", () => {
    expect(isAppReviewToken("3b241101-e2bb-4255-8caf-4136c566a962")).toBe(true);
    expect(isAppReviewToken("verify-1")).toBe(false);
    expect(isAppReviewToken(null)).toBe(false);
  });
});
