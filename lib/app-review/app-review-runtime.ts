/**
 * 앱 스토어 리뷰 요청 — 실행부 (클라이언트 전용, 가벼운 입구 `note-app-review-moment.ts` 가 동적으로만 불러온다).
 * 판정·기억 규칙은 `app-review-policy.ts` 만. 설계 `docs/audit/app-store-review-prompt-design-2026-12-05.md` §10-7 (v3.1).
 *
 * 순서: 좋은 순간 → 기기 조건(설치본·로그인·기억·기기 1년·폰 바쁨·사용일·30초) → 1초 → 같은 주소 2초 → 웹 화면 확인
 *   → 기기 토큰 → 폰 저장소에 진행 중 기록 → 서버 선점(토큰) → claimed → 웹 확인 → 폰이 바쁨 확인·「띄움」 기록·창
 *   → 띄우지 않았으면 그 토큰으로 서버 기록 되돌림. 판단할 수 없으면 되돌리지 않고 다음 실행 복구로(두 번 묻지 않음 우선).
 * 실패·예외는 모두 삼킨다 — 원래 동작(글 올리기·리뷰·후기·친구)에 영향이 없어야 한다. 모든 대기는 제한 시간이 있다.
 */
import { getCurrentUser } from "@/lib/auth/get-current-user";
import { getActiveCallSessionCallId } from "@/lib/call/active-call-session";
import {
  APP_REVIEW_DEVICE_BUSY_WAIT_MS,
  APP_REVIEW_FETCH_TIMEOUT_MS,
  APP_REVIEW_NATIVE_REQUEST_TIMEOUT_MS,
  APP_REVIEW_NAV_GRACE_MS,
  APP_REVIEW_RECOVERY_RETRY_MS,
  APP_REVIEW_SETTLE_MS,
  applyAppReviewClaimResult,
  decideAppReviewClaim,
  isAppReviewReleaseFinal,
  parseAppReviewClaimResult,
  parseAppReviewReleaseResult,
  type AppReviewAccountMemo,
  type AppReviewMomentKind,
  type AppReviewPlatform,
} from "@/lib/app-review/app-review-policy";
import {
  beginAppReviewClaim,
  clearAppReviewPending,
  getAppReviewPending,
  isAppReviewDeviceRecentlyLaunched,
  isAppReviewNativeBusy,
  isAppReviewStoreInstall,
  requestNativeAppReview,
  resolveAppReviewReadyPlatform,
  wasAppReviewLaunched,
  type AppReviewPending,
} from "@/lib/app-review/native-app-review-bridge";
import { readAppReviewActiveDays } from "@/lib/app-review/note-app-review-moment";

export const APP_REVIEW_CLAIM_API = "/api/me/app-review/claim" as const;
export const APP_REVIEW_RELEASE_API = "/api/me/app-review/release" as const;

const MEMO_KEY_PREFIX = "dibay.appReview.v1.account.";
const DEVICE_WAIT_KEY = "dibay.appReview.v1.deviceWait";
export const APP_REVIEW_RECOVERY_KEY_PREFIX = "dibay.appReview.v1.recover.";

function readNumber(key: string): number | null {
  try {
    const n = Number(window.localStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function writeNumber(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    /* 서버 기록·토큰이 계정당 1번을 보장한다 */
  }
}

function removeKey(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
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

function writeMemo(userId: string, memo: AppReviewAccountMemo): void {
  try {
    window.localStorage.setItem(MEMO_KEY_PREFIX + userId, JSON.stringify(memo));
  } catch {
    /* ignore */
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * 웹에서 보이는 「쉬는 지점 아님」 — 화면 숨김·대화상자·시트·경고(수신 통화 띠·실패 화면)·키보드 입력·
 * 통화 상태(벨 포함, 읽기만)·오프라인·네트워크 안내 띠. 폰 자체 통화·벨은 네이티브가 따로 확인한다.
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

/** 기기 토큰(uuid v4) — iOS 15.0~15.3 등 crypto.randomUUID 가 없는 WebView 도 같은 형식으로 만든다 */
export function createAppReviewToken(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 서버 요청(제한 시간). AbortSignal.timeout 이 없는 WebView(iOS 16 미만 등)도 같은 제한 시간으로 끊는다 */
async function postJson(url: string, body: unknown): Promise<{ status: number | null; json: Record<string, unknown> | null }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), APP_REVIEW_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: res.status, json };
  } catch {
    return { status: null, json: null };
  } finally {
    window.clearTimeout(timer);
  }
}

/** 이 기기 「바쁨」 기다림 — 이번 좋은 순간이 창을 띄우지 못하고 되돌렸으면 24시간 선점하지 않는다(선점·되돌림 반복 방지) */
function markDeviceWait(): void {
  writeNumber(DEVICE_WAIT_KEY, Date.now() + APP_REVIEW_DEVICE_BUSY_WAIT_MS);
}

/**
 * 진행 중 토큰의 서버 기록을 되돌린다(폰이 띄우지 않았다고 확인된 뒤에만 부른다).
 * 끝난 결과면 진행 중·그 계정 기억을 지운다. 네트워크·5xx 면 남기고 하루 뒤 복구가 다시.
 */
async function releaseClaim(pending: AppReviewPending): Promise<void> {
  const { status, json } = await postJson(APP_REVIEW_RELEASE_API, { token: pending.token });
  const result = status === 200 && json?.ok === true ? parseAppReviewReleaseResult(json.result) : null;
  if (isAppReviewReleaseFinal(status, result)) {
    await clearAppReviewPending(pending.token);
    removeKey(APP_REVIEW_RECOVERY_KEY_PREFIX + pending.token);
    if (pending.userId) removeKey(MEMO_KEY_PREFIX + pending.userId);
    return;
  }
  writeNumber(APP_REVIEW_RECOVERY_KEY_PREFIX + pending.token, Date.now());
}

/**
 * 띄웠는지 폰에 물어 결과에 맞게 정리. 확인 못 하면 다음 실행으로.
 * fromMoment: 좋은 순간 흐름에서 띄우지 못했으면 기기 기다림(24시간)도 건다.
 */
async function settleByNative(pending: AppReviewPending, fromMoment: boolean): Promise<void> {
  const launched = await wasAppReviewLaunched(pending.token);
  if (launched === true) {
    if (pending.userId) writeMemo(pending.userId, { state: "done" });
    await clearAppReviewPending(pending.token);
    removeKey(APP_REVIEW_RECOVERY_KEY_PREFIX + pending.token);
    return;
  }
  if (fromMoment) markDeviceWait();
  if (launched === false) {
    await releaseClaim(pending);
    return;
  }
  writeNumber(APP_REVIEW_RECOVERY_KEY_PREFIX + pending.token, Date.now());
}

/**
 * 앱 시작·좋은 순간 앞: 남은 진행 중 기록 복구.
 * 되돌림은 토큰으로만 맞추므로 지금 로그인한 어느 계정이든 정리할 수 있다(계정이 바뀌어도 막히지 않음). 로그인 없으면 요청 없이 넘김.
 * 재시도는 하루 1번. 진행 중이 없으면 요청 0건 → false. 진행 중이 있거나 폰 기록을 읽지 못했으면 true — 이번 좋은 순간은 넘긴다.
 */
export async function recoverAppReviewPending(): Promise<boolean> {
  const platform = await resolveAppReviewReadyPlatform();
  if (!platform) return false;
  const read = await getAppReviewPending();
  if (read.state === "none") return false;
  if (read.state === "unknown") return true;
  const pending = read.pending;
  if (!getCurrentUser()?.id) return true;
  const last = readNumber(APP_REVIEW_RECOVERY_KEY_PREFIX + pending.token);
  if (last !== null && Date.now() - last < APP_REVIEW_RECOVERY_RETRY_MS) return true;
  await settleByNative(pending, false);
  return true;
}

async function launchAfterClaim(pending: AppReviewPending): Promise<void> {
  // 기록은 남았다. 그 사이 웹에서 통화·대화상자·화면 숨김이 생겼으면 띄우지 않고 되돌린다.
  if (isAppReviewScreenBusy()) {
    await settleByNative(pending, true);
    return;
  }
  let launch: { launched: boolean; reason?: string } | null = null;
  try {
    launch = await requestNativeAppReview(pending.token, APP_REVIEW_NATIVE_REQUEST_TIMEOUT_MS);
  } catch {
    // 거절·시간 초과로는 되돌리지 않는다 — 폰에 띄웠는지 묻고, 안 띄웠으면 그 토큰을 포기시킨 뒤 되돌림
    await settleByNative(pending, true);
    return;
  }
  if (launch.launched) {
    writeMemo(pending.userId, { state: "done" });
    await clearAppReviewPending(pending.token);
    return;
  }
  // 이유와 상관없이 띄우지 못했으면 기기 기다림 — 같은 원인으로 선점·되돌림을 반복하지 않는다
  markDeviceWait();
  await releaseClaim(pending);
}

async function runAppReviewMoment(): Promise<void> {
  if (await recoverAppReviewPending()) return;

  const platform: AppReviewPlatform | null = await resolveAppReviewReadyPlatform();
  if (!platform) return;
  const userId = getCurrentUser()?.id ?? null;
  const memo = userId ? readMemo(userId) : null;
  const storeInstall = await isAppReviewStoreInstall();
  const pre = decideAppReviewClaim({
    pluginAvailable: true,
    storeInstall,
    userId,
    memo,
    deviceRecentlyLaunched: storeInstall && userId ? await isAppReviewDeviceRecentlyLaunched() : false,
    deviceWaitUntil: readNumber(DEVICE_WAIT_KEY),
    nativeBusy: storeInstall && userId ? await isAppReviewNativeBusy() : false,
    activeDays: readAppReviewActiveDays(),
    sessionMs: performance.now(),
    nowMs: Date.now(),
  });
  if (!pre.go || !userId) return;

  await wait(APP_REVIEW_NAV_GRACE_MS);
  const path = window.location.pathname + window.location.search;
  await wait(APP_REVIEW_SETTLE_MS);
  if (window.location.pathname + window.location.search !== path) return;
  if (isAppReviewScreenBusy()) return;
  if (getCurrentUser()?.id !== userId) return;
  if (await isAppReviewNativeBusy()) return;

  const pending: AppReviewPending = { token: createAppReviewToken(), userId };
  if (!(await beginAppReviewClaim(pending.token, userId))) return;

  const { status, json } = await postJson(APP_REVIEW_CLAIM_API, { platform, token: pending.token });
  const outcome = applyAppReviewClaimResult(
    status === 200 && json?.ok === true ? parseAppReviewClaimResult(json.result) : null,
    typeof json?.eligible_at === "string" ? json.eligible_at : null,
    Date.now()
  );
  if (!outcome.showPrompt) {
    writeMemo(userId, outcome.memo);
    if (outcome.clearPending) await clearAppReviewPending(pending.token);
    else writeNumber(APP_REVIEW_RECOVERY_KEY_PREFIX + pending.token, Date.now());
    return;
  }
  await launchAfterClaim(pending);
}

let inFlight = false;

/** 좋은 순간 실행 (입구가 부른다 · await 하지 않는다). 한 번에 하나만 진행 */
export function runAppReviewMomentEntry(_kind: AppReviewMomentKind): void {
  if (inFlight) return;
  inFlight = true;
  void runAppReviewMoment()
    .catch(() => undefined)
    .finally(() => {
      inFlight = false;
    });
}

/** 앱 시작 복구 (입구가 진행 중이 있을 때만 부른다) */
export function runAppReviewRecoveryEntry(): void {
  if (inFlight) return;
  inFlight = true;
  void recoverAppReviewPending()
    .catch(() => undefined)
    .finally(() => {
      inFlight = false;
    });
}
