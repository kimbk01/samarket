/**
 * 앱 스토어 리뷰 요청 — 실행부 (클라이언트 전용). 판정은 `app-review-policy.ts` 만.
 * 설계 `docs/audit/app-store-review-prompt-design-2026-12-05.md` §4-2·§4-5.
 *
 * 순서: 좋은 순간 성공 → 1초(화면 이동) → 그 주소에서 2초 그대로 → 조건 확인 → 서버 선점(계정당 1번)
 *       → claimed 일 때만 스토어 시스템 리뷰 창.
 * 실패·예외는 모두 삼킨다 — 원래 동작(글 올리기·리뷰·거래·친구)에 영향이 없어야 한다.
 */
import { getCurrentUser } from "@/lib/auth/get-current-user";
import { getActiveCallSessionCallId } from "@/lib/call/active-call-session";
import {
  APP_REVIEW_NAV_GRACE_MS,
  APP_REVIEW_SETTLE_MS,
  addAppReviewActiveDay,
  appReviewLocalDay,
  applyAppReviewClaimResult,
  decideAppReviewClaim,
  parseAppReviewClaimResult,
  type AppReviewAccountMemo,
  type AppReviewMomentKind,
} from "@/lib/app-review/app-review-policy";
import {
  isAppReviewStoreInstall,
  requestNativeAppReview,
  resolveAppReviewNativePlatform,
} from "@/lib/app-review/native-app-review-bridge";

export const APP_REVIEW_CLAIM_API = "/api/me/app-review/claim" as const;

const DAYS_KEY = "dibay.appReview.v1.days";
const MEMO_KEY_PREFIX = "dibay.appReview.v1.account.";

function readDays(): string[] {
  try {
    const raw = window.localStorage.getItem(DAYS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((d): d is string => typeof d === "string") : [];
  } catch {
    return [];
  }
}

function readMemo(userId: string): AppReviewAccountMemo | null {
  try {
    const raw = window.localStorage.getItem(MEMO_KEY_PREFIX + userId);
    if (!raw) return null;
    const v = JSON.parse(raw) as { state?: unknown; until?: unknown };
    if (v?.state === "done") return { state: "done" };
    if (v?.state === "wait" && typeof v.until === "number") return { state: "wait", until: v.until };
    return null;
  } catch {
    return null;
  }
}

function writeMemo(userId: string, memo: AppReviewAccountMemo | null): void {
  try {
    if (memo) window.localStorage.setItem(MEMO_KEY_PREFIX + userId, JSON.stringify(memo));
  } catch {
    /* 저장 실패 — 서버 기록이 계정당 1번을 보장한다 */
  }
}

/** 앱을 연 날 기록 (설치 앱·리뷰 플러그인이 있을 때만) */
export function noteAppReviewActiveDay(now: Date = new Date()): void {
  if (typeof window === "undefined") return;
  if (!resolveAppReviewNativePlatform()) return;
  try {
    const next = addAppReviewActiveDay(readDays(), appReviewLocalDay(now));
    window.localStorage.setItem(DAYS_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * 쉬는 지점이 아니면 true — 화면 숨김·대화상자·시트·경고(수신 통화 띠·실패 화면)·키보드 입력·
 * 통화 중(벨 포함, 읽기만)·오프라인·네트워크 안내 띠.
 */
export function isAppReviewScreenBusy(): boolean {
  if (document.visibilityState !== "visible") return true;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (getActiveCallSessionCallId() !== null) return true;
  if (document.documentElement.hasAttribute("data-network-notice")) return true;
  if (document.querySelector('[aria-modal="true"], [role="dialog"], [role="alertdialog"], [role="alert"]')) return true;
  const el = document.activeElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  return false;
}

let inFlight = false;

async function runAppReviewMoment(): Promise<void> {
  const platform = resolveAppReviewNativePlatform();
  const userId = getCurrentUser()?.id ?? null;
  const pre = decideAppReviewClaim({
    pluginAvailable: platform !== null,
    storeInstall: platform ? await isAppReviewStoreInstall() : false,
    userId,
    memo: userId ? readMemo(userId) : null,
    activeDays: readDays(),
    sessionMs: performance.now(),
    nowMs: Date.now(),
  });
  if (!pre.go || !platform || !userId) return;

  await wait(APP_REVIEW_NAV_GRACE_MS);
  const path = window.location.pathname + window.location.search;
  await wait(APP_REVIEW_SETTLE_MS);
  if (window.location.pathname + window.location.search !== path) return;
  if (isAppReviewScreenBusy()) return;
  if (getCurrentUser()?.id !== userId) return;

  const res = await fetch(APP_REVIEW_CLAIM_API, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ platform }),
  });
  const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: unknown; eligible_at?: unknown } | null;
  const outcome = applyAppReviewClaimResult(
    res.ok && json?.ok ? parseAppReviewClaimResult(json.result) : null,
    typeof json?.eligible_at === "string" ? json.eligible_at : null,
    Date.now()
  );
  writeMemo(userId, outcome.memo);
  if (!outcome.showPrompt) return;
  // 기록은 이미 남았다(계정당 1번). 그 사이 통화·대화상자·화면 숨김이 생겼으면 띄우지 않는다 —
  // 방해보다 1번 놓치는 쪽을 택한다(스토어 정책: 흐름을 끊지 말 것).
  if (isAppReviewScreenBusy()) return;
  await requestNativeAppReview();
}

/**
 * 좋은 순간 성공 지점에서 부른다 (await 하지 않는다). 한 번에 하나만 진행.
 */
export function noteAppReviewMoment(_kind: AppReviewMomentKind): void {
  if (typeof window === "undefined") return;
  if (inFlight) return;
  if (!resolveAppReviewNativePlatform()) return;
  inFlight = true;
  void runAppReviewMoment()
    .catch(() => undefined)
    .finally(() => {
      inFlight = false;
    });
}
