/**
 * 앱 스토어 리뷰 요청 — 판정 단일 정의 (설계 `docs/audit/app-store-review-prompt-design-2026-12-05.md` §10 v3.1).
 * Owner 2026-12-05 「매번 나오면 안되는 부분이고 리뷰는 아이디당 한번, 등 규정을 준수」 · 2026-12-06 「구현·DB 적용 진행」(v3.1).
 *
 * - 계정당 평생 1번: 서버 `claim_app_review_prompt` 가 `claimed` 를 줄 때만 시스템 창을 부른다(이 파일은 그 앞 조건·기억 규칙만).
 * - 사전 질문 없음(Google Play 인앱 리뷰 정책 · Apple 심사 지침 5.6.1) — 화면을 그리지 않는다.
 * - 점수로 거르지 않는다(Apple 「filtered feedback」 금지) — 순간은 「보냈다」는 사실만.
 *
 * 서버·클라이언트 공용 순수 함수만 둔다.
 */

/** 좋은 순간 — 실제 성공 지점(설계 §10-2 4·5)에서만 부른다. 구매 확정은 넣지 않는다(바로 다음이 거래 후기 쓰기) */
export const APP_REVIEW_MOMENT_KINDS = ["lounge_post", "store_review", "trade_rating", "friend_accept"] as const;
export type AppReviewMomentKind = (typeof APP_REVIEW_MOMENT_KINDS)[number];

/** 이 기기에서 디바이를 연 서로 다른 날 수 하한 */
export const APP_REVIEW_MIN_ACTIVE_DAYS = 5;
/** 좋은 순간 뒤 결과 화면에 그대로 있어야 하는 시간 */
export const APP_REVIEW_SETTLE_MS = 2_000;
/** 성공 직후 화면 이동이 끝나기를 기다리는 시간(이 뒤 주소를 기준으로 2초 비교) */
export const APP_REVIEW_NAV_GRACE_MS = 1_000;
/** 앱을 연 뒤 이 시간 안에는 묻지 않는다(첫 실행·진입 중 금지) */
export const APP_REVIEW_MIN_SESSION_MS = 30_000;
/** 기억하는 사용일 최대 개수 */
export const APP_REVIEW_ACTIVE_DAYS_KEEP = 10;

/** 서버 요청 제한 시간 */
export const APP_REVIEW_FETCH_TIMEOUT_MS = 8_000;
/** 네이티브 창 요청 제한 시간 (넘으면 wasLaunched 로 확인) */
export const APP_REVIEW_NATIVE_REQUEST_TIMEOUT_MS = 10_000;
/** 네이티브 짧은 질의 제한 시간 (설치본·바쁨·기록 확인) */
export const APP_REVIEW_NATIVE_QUERY_TIMEOUT_MS = 4_000;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** 서버 실패·시간 초과 뒤 기다림 */
export const APP_REVIEW_FAILURE_WAIT_MS = DAY_MS;
/** 탈퇴 신청 등(ineligible) 뒤 다시 확인 */
export const APP_REVIEW_INELIGIBLE_WAIT_MS = 7 * DAY_MS;
/** 다른 기기가 이미 띄운 계정(already) — 영구 끝이 아니라 30일 뒤 한 번 더 확인(그 기기가 되돌렸을 수 있음) */
export const APP_REVIEW_ALREADY_WAIT_MS = 30 * DAY_MS;
/** 다른 기기가 선점 중(recent) — 서버 eligible_at 이 없을 때 기본 */
export const APP_REVIEW_RECENT_WAIT_MS = 25 * HOUR_MS;
/** 네이티브가 「바쁨」(통화·소리 모드)이었던 기기 — 선점·되돌림 반복 방지 */
export const APP_REVIEW_DEVICE_BUSY_WAIT_MS = DAY_MS;
/** 진행 중 기록 복구(되돌림) 재시도 간격 — 네트워크·5xx 일 때만 다시 */
export const APP_REVIEW_RECOVERY_RETRY_MS = DAY_MS;

export type AppReviewPlatform = "android" | "ios";

/** 서버 선점 결과 (`claim_app_review_prompt` 반환) */
export type AppReviewClaimResult = "claimed" | "recent" | "already" | "too_new" | "ineligible" | "invalid";
/** 서버 되돌림 결과 (`release_app_review_prompt` 반환) */
export type AppReviewReleaseResult = "released" | "not_found" | "invalid";

/** 계정별 기기 기억 — done: 다시 시도 안 함 / wait: until(ms) 전까지 시도 안 함 */
export type AppReviewAccountMemo = { state: "done" } | { state: "wait"; until: number };

/** 기기 날짜(YYYY-MM-DD, 기기 현지) */
export function appReviewLocalDay(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** 사용일 목록에 오늘을 더한다(중복 없음·최근 N개) */
export function addAppReviewActiveDay(days: readonly string[], today: string): string[] {
  const valid = days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  if (valid.includes(today)) return valid.slice(-APP_REVIEW_ACTIVE_DAYS_KEEP);
  return [...valid, today].sort().slice(-APP_REVIEW_ACTIVE_DAYS_KEEP);
}

export type AppReviewDecisionInput = {
  /** 리뷰 플러그인(계약 v3 이상)이 있는 새 바이너리 */
  pluginAvailable: boolean;
  /** 스토어 설치본(Play 스토어 / App Store 판) */
  storeInstall: boolean;
  /** 로그인 회원 id */
  userId: string | null;
  /** 이 계정의 기기 기억 */
  memo: AppReviewAccountMemo | null;
  /** 이 기기가 1년 안에 창을 띄움(다른 계정 포함) */
  deviceRecentlyLaunched: boolean;
  /** 이 기기 바쁨 기다림 끝 시각(ms) */
  deviceWaitUntil: number | null;
  /** 지금 폰이 통화·벨 중 */
  nativeBusy: boolean;
  /** 기기 사용일 목록 */
  activeDays: readonly string[];
  /** 앱을 연 뒤 지난 시간 */
  sessionMs: number;
  nowMs: number;
};

export type AppReviewDecision =
  | { go: true }
  | {
      go: false;
      reason:
        | "no_plugin"
        | "not_store_install"
        | "not_member"
        | "account_done"
        | "account_wait"
        | "device_recent"
        | "device_wait"
        | "native_busy"
        | "few_active_days"
        | "session_too_short";
    };

/** 서버 선점을 부를지 (화면 조건(2초·대화상자)은 실행부가 본다) */
export function decideAppReviewClaim(input: AppReviewDecisionInput): AppReviewDecision {
  if (!input.pluginAvailable) return { go: false, reason: "no_plugin" };
  if (!input.storeInstall) return { go: false, reason: "not_store_install" };
  if (!input.userId) return { go: false, reason: "not_member" };
  if (input.memo?.state === "done") return { go: false, reason: "account_done" };
  if (input.memo?.state === "wait" && input.nowMs < input.memo.until) return { go: false, reason: "account_wait" };
  if (input.deviceRecentlyLaunched) return { go: false, reason: "device_recent" };
  if (input.deviceWaitUntil !== null && input.nowMs < input.deviceWaitUntil) return { go: false, reason: "device_wait" };
  if (input.nativeBusy) return { go: false, reason: "native_busy" };
  if (new Set(input.activeDays).size < APP_REVIEW_MIN_ACTIVE_DAYS) return { go: false, reason: "few_active_days" };
  if (input.sessionMs < APP_REVIEW_MIN_SESSION_MS) return { go: false, reason: "session_too_short" };
  return { go: true };
}

function untilFrom(iso: string | null, nowMs: number, fallbackMs: number): number {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(at) && at > nowMs ? at : nowMs + fallbackMs;
}

/**
 * 서버 선점 결과 → 창을 부를지 · 기기 기억 · 진행 중 기록을 지워도 되는지.
 * claimed 외에는 서버에 이 토큰 기록이 없다(서버는 토큰이 같을 때만 claimed) → 진행 중을 지운다.
 * 결과를 모름(네트워크·시간 초과·5xx)이면 서버가 기록했을 수 있으므로 진행 중을 남긴다(복구가 되돌림).
 */
export function applyAppReviewClaimResult(
  result: AppReviewClaimResult | null,
  eligibleAtIso: string | null,
  nowMs: number
): { showPrompt: boolean; memo: AppReviewAccountMemo; clearPending: boolean } {
  switch (result) {
    case "claimed":
      return { showPrompt: true, memo: { state: "done" }, clearPending: false };
    case "recent":
      return {
        showPrompt: false,
        memo: { state: "wait", until: untilFrom(eligibleAtIso, nowMs, APP_REVIEW_RECENT_WAIT_MS) },
        clearPending: true,
      };
    case "already":
      return { showPrompt: false, memo: { state: "wait", until: nowMs + APP_REVIEW_ALREADY_WAIT_MS }, clearPending: true };
    case "too_new":
      return {
        showPrompt: false,
        memo: { state: "wait", until: untilFrom(eligibleAtIso, nowMs, APP_REVIEW_FAILURE_WAIT_MS) },
        clearPending: true,
      };
    case "ineligible":
      return { showPrompt: false, memo: { state: "wait", until: nowMs + APP_REVIEW_INELIGIBLE_WAIT_MS }, clearPending: true };
    case "invalid":
      return { showPrompt: false, memo: { state: "wait", until: nowMs + APP_REVIEW_FAILURE_WAIT_MS }, clearPending: true };
    default:
      return { showPrompt: false, memo: { state: "wait", until: nowMs + APP_REVIEW_FAILURE_WAIT_MS }, clearPending: false };
  }
}

/**
 * 되돌림 응답 → 진행 중을 지워도 되는지(끝난 결과).
 * released·not_found·invalid 와 400(토큰 형식 오류 — 다시 해도 같음)만 끝.
 * 401·403(로그인 만료 등)·네트워크·5xx 는 다시(하루 1번) — 되돌림은 토큰만으로 맞추므로 다시 로그인하면 정리된다.
 */
export function isAppReviewReleaseFinal(httpStatus: number | null, result: AppReviewReleaseResult | null): boolean {
  if (result) return true;
  return httpStatus === 400;
}

export function parseAppReviewClaimResult(value: unknown): AppReviewClaimResult | null {
  return value === "claimed" ||
    value === "recent" ||
    value === "already" ||
    value === "too_new" ||
    value === "ineligible" ||
    value === "invalid"
    ? value
    : null;
}

export function parseAppReviewReleaseResult(value: unknown): AppReviewReleaseResult | null {
  return value === "released" || value === "not_found" || value === "invalid" ? value : null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isAppReviewToken(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}
