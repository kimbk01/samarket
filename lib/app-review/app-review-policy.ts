/**
 * 앱 스토어 리뷰 요청 — 판정 단일 정의 (설계 `docs/audit/app-store-review-prompt-design-2026-12-05.md` §4).
 * Owner 2026-12-05 「매번 나오면 안되는 부분이고 리뷰는 아이디당 한번, 등 규정을 준수」 · 「구현·DB 적용 진행」.
 *
 * - 계정당 평생 1번: 서버 `claim_app_review_prompt` 가 `claimed` 를 줄 때만 시스템 창을 부른다(이 파일은 그 앞 조건만).
 * - 사전 질문 없음(Google Play 인앱 리뷰 정책 · Apple 심사 지침 5.6.1) — 화면을 그리지 않는다.
 *
 * 서버·클라이언트 공용 순수 함수만 둔다.
 */

/** 좋은 순간 — 실제 성공 지점(설계 §4-3)에서만 부른다 */
export const APP_REVIEW_MOMENT_KINDS = [
  "lounge_post",
  "store_review",
  "trade_rating",
  "trade_buyer_confirm",
  "friend_accept",
] as const;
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

export type AppReviewPlatform = "android" | "ios";

/** 서버 선점 결과 (`claim_app_review_prompt` 반환) */
export type AppReviewClaimResult = "claimed" | "already" | "too_new" | "ineligible" | "invalid";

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
  /** 리뷰 플러그인이 있는 새 바이너리 */
  pluginAvailable: boolean;
  /** 스토어 설치본(Play 스토어 / App Store 판) */
  storeInstall: boolean;
  /** 로그인 회원 id */
  userId: string | null;
  /** 이 계정의 기기 기억 */
  memo: AppReviewAccountMemo | null;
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
        | "few_active_days"
        | "session_too_short";
    };

/** 서버 선점을 부를지 (조건 1~6 · 설계 §4-2). 화면 조건(2초·대화상자)은 실행부가 본다 */
export function decideAppReviewClaim(input: AppReviewDecisionInput): AppReviewDecision {
  if (!input.pluginAvailable) return { go: false, reason: "no_plugin" };
  if (!input.storeInstall) return { go: false, reason: "not_store_install" };
  if (!input.userId) return { go: false, reason: "not_member" };
  if (input.memo?.state === "done") return { go: false, reason: "account_done" };
  if (input.memo?.state === "wait" && input.nowMs < input.memo.until) return { go: false, reason: "account_wait" };
  if (new Set(input.activeDays).size < APP_REVIEW_MIN_ACTIVE_DAYS) return { go: false, reason: "few_active_days" };
  if (input.sessionMs < APP_REVIEW_MIN_SESSION_MS) return { go: false, reason: "session_too_short" };
  return { go: true };
}

/** 서버 결과 → 시스템 창을 부를지 · 기기 기억 */
export function applyAppReviewClaimResult(
  result: AppReviewClaimResult | null,
  eligibleAtIso: string | null,
  nowMs: number
): { showPrompt: boolean; memo: AppReviewAccountMemo | null } {
  switch (result) {
    case "claimed":
      return { showPrompt: true, memo: { state: "done" } };
    case "already":
    case "ineligible":
      return { showPrompt: false, memo: { state: "done" } };
    case "too_new": {
      const at = eligibleAtIso ? Date.parse(eligibleAtIso) : NaN;
      const until = Number.isFinite(at) && at > nowMs ? at : nowMs + 24 * 60 * 60 * 1000;
      return { showPrompt: false, memo: { state: "wait", until } };
    }
    default:
      // invalid·네트워크 실패 — 기억하지 않고 다음 좋은 순간에 다시
      return { showPrompt: false, memo: null };
  }
}

export function parseAppReviewClaimResult(value: unknown): AppReviewClaimResult | null {
  return value === "claimed" || value === "already" || value === "too_new" || value === "ineligible" || value === "invalid"
    ? value
    : null;
}
