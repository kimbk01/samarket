/**
 * 기기 네트워크 상태 판정 — 설계 `docs/audit/loading-spinner-network-notice-design-2026-11-22.md` §3-3 (P2).
 *
 * 목적: 네트워크 문제일 때 「DIBAY 문제가 아니라 휴대폰 연결 문제」인지, 반대로 DIBAY 쪽 문제인지 정확히 알린다.
 *
 * 신호 (새 숫자 없음 — 8초 = `NAVIGATION_STALL_DEADLINE_MS`, 하단 탭 계약 v2 승인 값):
 * 1. 기기: `navigator.onLine === false` 또는 네이티브 값 「인터넷 없음」(P3 `readNativeInternetSignal`) → 휴대폰 인터넷 끊김.
 * 2. DIBAY 요청 결과: 전역 fetch 를 **읽기만** 하는 관찰 1개(요청·응답 무변경 — `supabase-call-counter` 와 같은 방식).
 *    대상 = 같은 출처 `/api/**`·Supabase REST 만 · 통화 경로(`call`) 제외(통화 변경 규정) · 미리받기·RSC 제외.
 * 3. 확인 요청 1건: DIBAY 요청이 응답 없이 실패하거나 8초 넘게 멈춘 「사건」마다 1번만, 그 뒤 DIBAY 요청이 1번 성공할 때까지 다시 보내지 않는다.
 *    주소 = OS 가 스스로 쓰는 연결 확인 주소(iPhone `captive.apple.com` · 그 밖 `gstatic.com/generate_204`, 둘 다 HTTPS).
 *    `no-cors`·`no-store`·쿠키 없음·사용자 정보 없음. 운영 Supabase 요청 0건 추가.
 *
 * 판정:
 * - device_offline   : 기기 끊김, 또는 확인 요청도 응답 없이 실패(와이파이는 붙었는데 인터넷이 안 됨)
 * - device_unstable  : 기기 연결은 있는데 확인 요청도 8초 안에 끝나지 않음(느림·끊김)
 * - dibay_unreachable: 확인 요청은 8초 안에 성공했는데 DIBAY 요청만 실패·멈춤
 * - ok               : 기본 · DIBAY 요청이 8초 안에 성공하면 언제든 ok 로 돌아온다
 * DIBAY 5xx 는 전역 상태로 올리지 않는다(한 API 오류를 「DIBAY 전체 장애」로 보지 않음) — 그 화면 문구로만.
 *
 * 고착 해소 (2026-12-03 · 설계 `docs/audit/resume-network-recovery-audit-2026-12-03.md` §5-2 D2 · Owner 「PR A 구현」):
 * - 멈춤·느림은 **화면이 보이는 동안의 요청만** 판정한다. 요청 도중 문서가 숨겨졌으면(기기 잠듦·백그라운드) 그 요청으로는
 *   확인 요청·상태 판정을 하지 않고, 늦게 성공해도 정상으로 친다 — 잠든 시간을 「멈춤」으로 세어 정상 네트워크에서
 *   「DIBAY 연결 문제」 띠가 남던 결함(감사 §1-2 재현) 차단.
 * - 띠가 문제 상태(기기 끊김 포함, 단 기기가 「연결됨」일 때)에서 화면이 다시 보이면 DB 를 쓰지 않는
 *   `GET /api/app/web-version`(no-store) 1건으로 다시 판정한다(띠가 없으면 0건). 8초 안 성공이면 정상.
 * - 기기 `online` 은 실제 인터넷보다 먼저 온다(독립 재감사 F5) → 바로 정상으로 바꾸지 않고 같은 확인 요청을
 *   1·2·4초 뒤 보내(앞이 성공하면 멈춤) 성공했을 때만 정상 + 연결 복귀 신호. 실제로 보낸 확인은 최대 3번.
 *   기기가 아직 「인터넷 없음」(Android 인터넷 확인 지연)이라 못 보낸 차례는 3번에 세지 않고 4초 간격으로 기다리되,
 *   기다림 합계는 `NETWORK_HEALTH_ONLINE_VERIFY_MAX_WAIT_MS` 상한(확인 요청 시간은 별도, 1건당 최대 8초 — 최악 약 51초)
 *   (재감사 N2 — 확인 지연 동안 차례를 다 써 띠가 남던 문제).
 *   (상한 있는 재시도 1·2·4초 = 거래 위치 하드락 `TRADE_MARKETPLACE_HYDRATE_RETRY_DELAYS_MS` 와 같은 승인 방식)
 * - 문제 상태 → 정상으로 바뀌면 연결 복귀 신호(`health_ok`), 정상 상태에서 `online` 확인 성공이면 `online_verified`.
 *
 * 오판·고착 보완 (2026-12-05 · 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §2 결함 8·9·10 · Owner 「승인, 구현 진행」):
 * - 결함 8: 연결 확인 요청 도중 문서가 숨겨졌으면(잠금·앱 전환) 그 판정을 버린다 — 깨어난 뒤 숨은 시간을 「8초 넘음」으로
 *   세어 정상 네트워크에서 「불안정」 띠가 남던 경로(단위 시험 재현 · 운영 iPhone 숨김 453초 기록과 같은 조건).
 * - 결함 9: 띠가 떠 있는 동안 화면이 보이면 같은 DIBAY 확인 요청을 8초 간격 최대 3번 보낸다(보이는 구간·문제 사건마다).
 *   예전에는 화면에 머물면 다른 요청이 우연히 성공하거나 앱을 숨겼다 열 때까지 띠·실패 화면이 남았다. 평상시(정상) 0건.
 * - 결함 10: 상태가 왜 바뀌었는지(`getNetworkHealthCause`)를 남겨 진입 기록 1줄로 보낸다(Vercel 로그만).
 *
 * 남은 위험 감사 2차 (2026-12-05 · 같은 설계 §7 7·11·12·13·14):
 * - 7: 다시 판정 반복·보임 즉시 다시 판정은 **휴대폰 문제(`device_offline`·`device_unstable`)일 때만**. `dibay_unreachable` 은
 *   DB 를 쓰지 않는 `/api/app/web-version` 성공으로 풀지 않는다 — 실제 DIBAY 요청 성공(관찰 `request`) 또는 기기 `online` 확인으로만.
 *   (승인 설계 결함 9 「띠가 떠 있는 동안」과 다름 — 서버가 힘들 때 8~16초마다 거짓 「다시 연결됨」·복귀 신호가 반복되던 결함.)
 * - 11: 다시 보임 때 새 배포 확인(`web-version-resume`)이 바로 돌 조건이면 즉시 다시 판정을 건너뛴다(같은 순간 web-version 2건 방지).
 *   그 확인 요청도 관찰 대상이라 성공하면 휴대폰 문제 상태는 풀린다(DIBAY 상태는 위 7 대로 안 풀림).
 * - 12: `online`·네이티브 인터넷 복귀 확인이 끝났는데도 휴대폰 문제 상태이고 화면이 보이면 다시 판정 반복을 이어 붙인다.
 * - 13: 통화 화면 경로에서는 다시 판정 반복을 돌리지 않는다(관찰 제외와 같은 경로 판정 — 통화 코드 무변경).
 * - 14: `net_notice` 기록은 여기서만(띠 다시 마운트 중복 없음). 문제 구간(상태·원인·시작 시각)을 기억했다가 정상으로
 *   돌아올 때 구간당 1건(마지막 문제 상태·원인·지속 시간)만 보낸다. 문제 시작 때는 보내지 않는다.
 */
import { NAVIGATION_STALL_DEADLINE_MS, isCallPathForNavigationStall } from "@/lib/net/navigation-stall-policy";
import { classifyRequestFailure } from "@/lib/net/classify-request-failure";
import { resolveCapacitorShellPlatform } from "@/lib/platform/capacitor-native";
import { dispatchConnectivityRestored } from "@/lib/net/connectivity-restored-event";
import { noteEntryNetworkNotice } from "@/lib/telemetry/entry-telemetry.client";

export type NetworkHealthState = "ok" | "device_offline" | "device_unstable" | "dibay_unreachable";

const INSTALLED_MARK = "__dibayNetworkHealthObserver";
const APPLE_CHECK_URL = "https://captive.apple.com/hotspot-detect.html";
const GOOGLE_CHECK_URL = "https://www.gstatic.com/generate_204";
/** 띠가 떠 있을 때 다시 판정하는 DIBAY 요청 — DB·인증·쿠키 미사용(`app/api/app/web-version/route.ts`) */
export const NETWORK_HEALTH_RECHECK_PATH = "/api/app/web-version";
/** 기기 `online` 뒤 확인 요청 간격 — 상한 3번 */
export const NETWORK_HEALTH_ONLINE_VERIFY_DELAYS_MS = [1_000, 2_000, 4_000] as const;
/** `online` 뒤 확인 순서의 기다림 합계 상한(확인 요청 시간 제외) — Android 하단 탭·문서 대기 상한(8초·10초)보다 넉넉하게 30초 */
export const NETWORK_HEALTH_ONLINE_VERIFY_MAX_WAIT_MS = 30_000;
/**
 * 네이티브 「인터넷 돌아옴」 알림 (설계 resume-network-recovery-audit-2026-12-03 §5-2 D9 · Owner 「PR D 구현」) —
 * Android `NetworkCallback`(OS 인터넷 검증) · iOS `NWPathMonitor`(경로 없음 → 있음). 기기가 내내 「연결됨」이라 `online` 이
 * 오지 않는 경우까지 받는다. `online` 과 같은 확인 순서(DIBAY 확인 요청 성공 뒤에만 정상·연결 복귀 신호)를 돈다. 구 바이너리는 보내지 않는다.
 * 통화 코드의 `online` 구독자에게는 가지 않는다(가짜 `online` 을 쓰지 않는 이유 — 통화 변경 규정).
 */
export const NATIVE_NETWORK_AVAILABLE_EVENT = "dibay:native-network-available";

type FetchLike = typeof fetch;

let state: NetworkHealthState = "ok";
/**
 * 마지막 상태 변경의 원인 — 진입 기록용(주소·개인정보 없음).
 * stall = DIBAY 요청 8초 멈춤 · network = DIBAY 요청 응답 없이 실패 · device = 기기 신호(`offline`·네이티브 인터넷 없음) ·
 * recheck = 띠가 떠 있을 때 다시 판정 성공 · online = 기기 `online` 뒤 확인 성공 · request = DIBAY 요청 8초 안 성공
 */
export type NetworkHealthCause = "stall" | "network" | "device" | "recheck" | "online" | "request";
let lastCause: NetworkHealthCause | null = null;
/** 판정을 부른 원인 — `evaluateAfterDibayTrouble` 이 상태를 바꿀 때 쓴다 */
let pendingTroubleCause: NetworkHealthCause = "network";
const listeners = new Set<() => void>();
/** 확인 요청을 이미 보낸 사건 — DIBAY 요청이 성공하면 풀린다 */
let probeSpent = false;
let probeInFlight = false;
let recheckInFlight = false;
/** 문서가 숨겨질 때마다 1 증가 — 요청 도중 숨김 여부 판정 */
let hiddenSerial = 0;

/** 휴대폰 쪽 문제(끊김·불안정) — 다시 판정 반복·보임 즉시 다시 판정은 이 상태에서만(§7-7) */
export function isDeviceNetworkProblem(s: NetworkHealthState): boolean {
  return s === "device_offline" || s === "device_unstable";
}

/** 통화 화면·통화 요청 경로 — 관찰 제외와 다시 판정 반복 제외가 같이 쓴다(통화 변경 규정 · §7-13) */
export function isCallScreenPathForNetworkHealth(pathname: string): boolean {
  return /call/i.test(pathname) || isCallPathForNavigationStall(pathname);
}

/** 기록용 벽시계 — 시험에서 바꾼다 */
let noticeNow: () => number = () => Date.now();
/** 지금 열린 문제 구간(정상 → 문제 ~ 정상) — 정상 복귀 때 1건으로 보낸다(§7-14) */
let noticeEpisode: { state: Exclude<NetworkHealthState, "ok">; cause: NetworkHealthCause | null; startedAt: number } | null = null;

function sendNetNotice(netState: NetworkHealthState, netCause: NetworkHealthCause | null, durationMs?: number): void {
  try {
    noteEntryNetworkNotice(netState, netCause, durationMs);
  } catch {
    /* 기록 실패는 판정에 영향 없음 */
  }
}

/**
 * 문제 구간당 1건(§7-14) — 정상 복귀 때만 마지막 문제 상태·원인·지속 시간을 보낸다(문서당 2건 = 구간 2개).
 * 문제 시작 때는 인터넷이 있어도 보내지 않는다. 문제 상태로 숨김·종료되면 보내지 않는다.
 */
function noteNetNoticeTransition(prev: NetworkHealthState, next: NetworkHealthState): void {
  try {
    if (next === "ok") {
      const ep = noticeEpisode;
      noticeEpisode = null;
      if (!ep || prev === "ok" || isInternetUnavailable()) return;
      sendNetNotice(ep.state, ep.cause, Math.max(0, noticeNow() - ep.startedAt));
      return;
    }
    /** 문제 시작·문제 사이 이동 때는 보내지 않는다 — 구간당 1건(정상 복귀 때, 마지막 문제 상태) */
    if (noticeEpisode) {
      noticeEpisode.state = next;
      noticeEpisode.cause = lastCause;
    } else {
      noticeEpisode = { state: next, cause: lastCause, startedAt: noticeNow() };
    }
  } catch {
    /* 기록 실패는 판정에 영향 없음 */
  }
}

function setState(next: NetworkHealthState, cause?: NetworkHealthCause): void {
  if (next === state) return;
  const prev = state;
  state = next;
  if (cause) lastCause = cause;
  noteNetNoticeTransition(prev, next);
  if (prev !== "ok" && next === "ok") dispatchConnectivityRestored("health_ok");
  for (const l of listeners) {
    try {
      l();
    } catch {
      /* 구독자 오류는 판정에 영향 없음 */
    }
  }
}

export function getNetworkHealthState(): NetworkHealthState {
  return state;
}

export function getNetworkHealthServerState(): NetworkHealthState {
  return "ok";
}

/** 마지막 상태 변경의 원인(진입 기록용). 아직 바뀐 적 없으면 null */
export function getNetworkHealthCause(): NetworkHealthCause | null {
  return lastCause;
}

export function subscribeNetworkHealth(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 네이티브 기기 인터넷 값(P3) — Android `DibayBootBridge.internetValidated()` "1"/"0"/"" (OS `NET_CAPABILITY_VALIDATED`) ·
 * iOS `window.__dibayNativeInternet` "0"/"" (`NWPathMonitor` 경로 없음만 확정). 구 바이너리는 값이 없다 → null.
 */
export function readNativeInternetSignal(win: unknown): "validated" | "offline" | null {
  try {
    const w = win as {
      DibayBootBridge?: { internetValidated?: () => unknown };
      __dibayNativeInternet?: unknown;
    } | null;
    if (!w) return null;
    const fn = w.DibayBootBridge?.internetValidated;
    if (typeof fn === "function") {
      const v = String(fn.call(w.DibayBootBridge) ?? "");
      if (v === "0") return "offline";
      if (v === "1") return "validated";
    }
    if (w.__dibayNativeInternet === "0") return "offline";
    return null;
  } catch {
    return null;
  }
}

function deviceReportsOffline(): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return typeof window !== "undefined" && readNativeInternetSignal(window) === "offline";
}

/**
 * 「인터넷 없음」 단일 판정 — 화면 이동 보류·하단 탭 감시·화면 밖 조각 실패 처리가 모두 이것만 본다
 * (설계 `app-entry-reaudit-2026-12-04` 10-4 1번 · Owner 「1단계 구현」 2026-12-04).
 * 기기 신호(`navigator.onLine`·네이티브 인터넷 값) 또는 확인 요청 결과 `device_offline`(와이파이는 붙었는데 인터넷 없음).
 * 예전에는 곳마다 `navigator.onLine` 만 봐서 와이파이만 붙은 경우를 놓쳤다(재감사 E3). 읽기만 — 요청 0건.
 */
export function isInternetUnavailable(): boolean {
  if (deviceReportsOffline()) return true;
  return state === "device_offline";
}

/**
 * 브라우저 신호만(`navigator.onLine === false`) — 「빠져나갈 길」 판정용(보류 60초 상한·감시 60초 상한).
 * 네이티브 값은 OS 연결 확인 주소를 막는 망에서 「없음」으로 굳을 수 있어(`import-with-chunk-retry` 독립 재감사 2)
 * 그것만으로 상한 뒤까지 붙잡지 않는다(1단계 독립 재감사 1).
 */
export function browserSignalsOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function resolveConnectivityCheckUrl(input: { platform: string | null; userAgent: string }): string {
  if (input.platform === "ios" || /iPhone|iPad|iPod|Macintosh/i.test(input.userAgent)) return APPLE_CHECK_URL;
  return GOOGLE_CHECK_URL;
}

export type NetworkHealthDeps = {
  /** 원래 fetch(관찰 전) — 확인 요청은 관찰 대상이 아니다 */
  rawFetch: FetchLike;
  checkUrl: () => string;
  now: () => number;
  stallMs: number;
  /** 문서 숨김 횟수(숨겨질 때마다 증가). 없으면 0 — 숨김 판정 안 함 */
  hiddenSerial?: () => number;
  /** 지금 문서가 숨겨져 있나. 없으면 false */
  isHidden?: () => boolean;
};

/** 확인 요청 1건 → 판정. 시험에서 직접 부른다. */
export async function evaluateAfterDibayTrouble(deps: NetworkHealthDeps): Promise<void> {
  const cause = pendingTroubleCause;
  if (deviceReportsOffline()) {
    setState("device_offline", "device");
    return;
  }
  if (probeSpent || probeInFlight) return;
  probeInFlight = true;
  probeSpent = true;
  const started = deps.now();
  const serialAtStart = deps.hiddenSerial?.() ?? 0;
  /** 결함 8 — 확인 요청 도중 숨김이 있었으면 그 판정은 버린다(다음 사건에서 다시 확인할 수 있게 사건도 푼다) */
  const spannedHidden = () => (deps.hiddenSerial?.() ?? 0) !== serialAtStart || deps.isHidden?.() === true;
  const settle = (next: NetworkHealthState) => {
    if (spannedHidden()) {
      probeSpent = false;
      return;
    }
    setState(next, next === "device_offline" && deviceReportsOffline() ? "device" : cause);
  };
  try {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), deps.stallMs) : null;
    try {
      await deps.rawFetch(deps.checkUrl(), {
        mode: "no-cors",
        cache: "no-store",
        credentials: "omit",
        redirect: "follow",
        signal: controller?.signal,
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
    settle(deps.now() - started >= deps.stallMs ? "device_unstable" : "dibay_unreachable");
  } catch (e) {
    if (deviceReportsOffline()) settle("device_offline");
    else if (classifyRequestFailure(e) === "aborted") settle("device_unstable");
    else settle("device_offline");
  } finally {
    probeInFlight = false;
  }
}

/** DIBAY 요청이 8초 안에 성공 → 정상 복귀 */
export function noteDibayRequestHealthy(cause: NetworkHealthCause = "request"): void {
  probeSpent = false;
  setState("ok", cause);
}

/**
 * DB 를 쓰지 않는 도달 확인(`/api/app/web-version`)이 8초 안에 성공 — 휴대폰 문제 상태만 풀고 DIBAY 서버 상태는 그대로(§7-7).
 * 새 배포 확인(`web-version-resume`)이 전역 fetch 로 보내 관찰에 잡히는 경로.
 */
function noteReachabilityHealthy(): void {
  if (state === "dibay_unreachable") return;
  probeSpent = false;
  setState("ok", state === "ok" ? "request" : "recheck");
}

function requestPathname(input: RequestInfo | URL, pageOrigin: string): string | null {
  try {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return new URL(raw, pageOrigin).pathname;
  } catch {
    return null;
  }
}

function supabaseOrigin(): string | null {
  try {
    const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    return raw ? new URL(raw).origin : null;
  } catch {
    return null;
  }
}

/** 관찰 대상 판정 — 순수 함수(시험 대상) */
export function isObservedDibayRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  env: { pageOrigin: string; supabaseOrigin: string | null }
): boolean {
  try {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, env.pageOrigin);
    if (isCallScreenPathForNetworkHealth(url.pathname)) return false;
    if (isLongRunningDibayApiPath(url.pathname)) return false;
    let headers: Headers | null = null;
    try {
      headers = new Headers(init?.headers ?? (typeof input === "object" && "headers" in input ? input.headers : undefined));
    } catch {
      headers = null;
    }
    if (headers?.get("rsc") || headers?.get("next-router-prefetch") || headers?.get("next-action")) return false;
    if (url.origin === env.pageOrigin) return url.pathname.startsWith("/api/");
    if (env.supabaseOrigin && url.origin === env.supabaseOrigin) return url.pathname.startsWith("/rest/");
    return false;
  } catch {
    return false;
  }
}

/**
 * 원래 8초를 넘을 수 있는 API — 멈춤이 아니라 정상 처리 시간이다. 화면이 자기 「진행 중」·실패 문구를 따로 보여 준다.
 * - `/api/post-translations`: 「번역 보기」 Claude 번역(서버 마감 50초 · 2026-12-04 운영 실측 긴 글 18.1초에
 *   「DIBAY 연결이 잠시 원활하지 않아요」가 잘못 뜸). 화면은 「번역 중…」·「다시 시도」.
 */
const LONG_RUNNING_DIBAY_API_PATHS: readonly string[] = ["/api/post-translations"];

export function isLongRunningDibayApiPath(pathname: string): boolean {
  return LONG_RUNNING_DIBAY_API_PATHS.includes(pathname.replace(/\/+$/, ""));
}

/** 관찰 감싸기 — 요청·응답을 바꾸지 않는다(같은 promise 를 그대로 돌려준다) */
export function wrapFetchWithNetworkHealth(inner: FetchLike, deps: NetworkHealthDeps & { isObserved: typeof isObservedDibayRequest; env: () => { pageOrigin: string; supabaseOrigin: string | null } }): FetchLike {
  const observed = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    const result = inner.call(this ?? globalThis, input, init);
    try {
      const env = deps.env();
      if (!deps.isObserved(input, init, env)) return result;
      /** 도달 확인 주소는 DIBAY 서버 상태를 풀지 않는다(§7-7) */
      const reachabilityOnly = requestPathname(input, env.pageOrigin) === NETWORK_HEALTH_RECHECK_PATH;
      const started = deps.now();
      const serialAtStart = deps.hiddenSerial?.() ?? 0;
      /** 요청 도중 문서가 숨겨졌거나 지금 숨겨져 있음 — 잠든 시간은 멈춤이 아니다 */
      const spannedHidden = () => (deps.hiddenSerial?.() ?? 0) !== serialAtStart || deps.isHidden?.() === true;
      let settled = false;
      const stallTimer = setTimeout(() => {
        if (!settled && !spannedHidden()) {
          pendingTroubleCause = "stall";
          void evaluateAfterDibayTrouble(deps);
        }
      }, deps.stallMs);
      result.then(
        (res) => {
          settled = true;
          clearTimeout(stallTimer);
          if (res.status >= 500) return;
          if (deps.now() - started < deps.stallMs || spannedHidden()) {
            if (reachabilityOnly) noteReachabilityHealthy();
            else noteDibayRequestHealthy();
          }
        },
        (err: unknown) => {
          settled = true;
          clearTimeout(stallTimer);
          if (spannedHidden()) return;
          const kind = classifyRequestFailure(err, init?.signal);
          if (kind === "network" || kind === "timeout") {
            pendingTroubleCause = "network";
            void evaluateAfterDibayTrouble(deps);
          }
        }
      );
    } catch {
      /* 관찰 실패는 요청에 영향 없음 */
    }
    return result;
  } as FetchLike;
  for (const key of Object.keys(inner)) {
    (observed as unknown as Record<string, unknown>)[key] = (inner as unknown as Record<string, unknown>)[key];
  }
  (observed as unknown as Record<string, boolean>)[INSTALLED_MARK] = true;
  return observed;
}

type RecheckDeps = Pick<NetworkHealthDeps, "rawFetch" | "now" | "stallMs">;

/**
 * 휴대폰 문제 상태(`device_offline`·`device_unstable`)일 때만 DIBAY 확인 요청 1건 → 8초 안 성공이면 정상. 시험에서 직접 부른다.
 * `dibay_unreachable` 은 보내지 않는다 — DB 를 쓰지 않는 이 주소의 성공은 DIBAY 서버 회복이 아니다(§7-7).
 * `device_offline` 은 기기가 「연결됨」(navigator·네이티브)일 때만 — 끊긴 기기에서 요청을 보내지 않는다.
 * `afterOnline` = 기기 `online` 직후 확인 — 어느 상태여도 보내고(기기가 다시 붙음 = 새 판정), 성공하면 연결 복귀 신호.
 * 실패·느림이면 상태를 바꾸지 않는다(다음 신호에서 다시). 성공했으면 true.
 */
export async function recheckWhileTroubled(deps: RecheckDeps, opts: { afterOnline?: boolean } = {}): Promise<boolean> {
  if (!opts.afterOnline && !isDeviceNetworkProblem(state)) return false;
  if (recheckInFlight || deviceReportsOffline()) return false;
  recheckInFlight = true;
  let ok = false;
  const started = deps.now();
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), deps.stallMs) : null;
  try {
    const res = await deps.rawFetch(NETWORK_HEALTH_RECHECK_PATH, {
      cache: "no-store",
      credentials: "omit",
      signal: controller?.signal,
    });
    if (res.ok && deps.now() - started < deps.stallMs) {
      ok = true;
      const wasOk = state === "ok";
      noteDibayRequestHealthy(opts.afterOnline ? "online" : "recheck"); // 문제 → 정상이면 여기서 health_ok
      if (wasOk && opts.afterOnline) dispatchConnectivityRestored("online_verified");
    }
  } catch {
    /* 아직 안 됨 — 다음 신호에서 다시 */
  } finally {
    if (timer) clearTimeout(timer);
    recheckInFlight = false;
  }
  return ok;
}

let onlineVerifyRun = 0;

/**
 * 기기 `online` 뒤 확인 — 1·2·4초 뒤(이후 4초 간격) 보내고 성공하면 멈춤. 실제로 보낸 확인 3번 · 기다림 합계 30초가 상한(요청 시간 별도).
 * 기기가 아직 「인터넷 없음」이거나 다른 확인이 진행 중이라 못 보낸 차례는 3번에 세지 않는다.
 * 새 `online` 이 오면 이전 순서는 버린다. 시험에서 직접 부른다.
 * 반환: 이 순서가 끝까지 돌았으면 true(새 `online` 에 밀려 버려졌으면 false) — 끝난 뒤 다시 판정 반복을 이어 붙일지 판단(§7-12).
 */
export async function verifyAfterOnline(
  deps: RecheckDeps,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<boolean> {
  const run = ++onlineVerifyRun;
  const delays = NETWORK_HEALTH_ONLINE_VERIFY_DELAYS_MS;
  let sent = 0;
  let waited = 0;
  for (let i = 0; sent < delays.length; i += 1) {
    const delay = delays[Math.min(i, delays.length - 1)]!;
    if (waited + delay > NETWORK_HEALTH_ONLINE_VERIFY_MAX_WAIT_MS) return run === onlineVerifyRun;
    await wait(delay);
    waited += delay;
    if (run !== onlineVerifyRun) return false;
    if (deviceReportsOffline() || recheckInFlight) continue;
    sent += 1;
    if (await recheckWhileTroubled(deps, { afterOnline: true })) return run === onlineVerifyRun;
  }
  return run === onlineVerifyRun;
}

/** 결함 9 — 띠가 떠 있는 동안 화면이 보이면 다시 판정하는 간격·횟수(8초 = 기존 멈춤 상한 · 3번 = `online` 뒤 확인과 같은 상한) */
export const NETWORK_HEALTH_TROUBLED_RECHECK_INTERVAL_MS = NAVIGATION_STALL_DEADLINE_MS;
export const NETWORK_HEALTH_TROUBLED_RECHECK_MAX = 3;
/** 건너뛴 차례 포함 최대 차례(8초 × 4 = 32초 ≈ `online` 뒤 확인 기다림 상한 30초) */
export const NETWORK_HEALTH_TROUBLED_RECHECK_MAX_TURNS = 4;

let troubledRecheckRun = 0;

/**
 * 휴대폰 문제 상태(끊김·불안정)인 동안 화면이 보이면 8초 간격으로 다시 판정(최대 3번 · 성공·정상·DIBAY 상태·숨김·통화 화면이면 멈춤).
 * 새 문제 사건·다시 보임마다 새로 시작하고 이전 순서는 버린다. 시험에서 직접 부른다.
 */
export async function recheckWhileTroubledVisible(
  deps: RecheckDeps & Pick<NetworkHealthDeps, "isHidden"> & { isCallScreen?: () => boolean },
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<void> {
  const run = ++troubledRecheckRun;
  const stop = () =>
    run !== troubledRecheckRun || !isDeviceNetworkProblem(state) || deps.isHidden?.() === true || deps.isCallScreen?.() === true;
  if (stop()) return;
  /** 기기 끊김 중 건너뛴 차례도 세는 전체 상한 — 끊김이 이어져도 타이머가 끝없이 돌지 않게(`verifyAfterOnline` 의 기다림 상한과 같은 뜻) */
  for (let sent = 0, turns = 0; sent < NETWORK_HEALTH_TROUBLED_RECHECK_MAX && turns < NETWORK_HEALTH_TROUBLED_RECHECK_MAX_TURNS; turns += 1) {
    await wait(NETWORK_HEALTH_TROUBLED_RECHECK_INTERVAL_MS);
    if (stop()) return;
    if (deviceReportsOffline() || recheckInFlight) continue;
    sent += 1;
    if (await recheckWhileTroubled(deps)) return;
  }
}

export function installNetworkHealthObserver(): void {
  try {
    if (typeof window === "undefined" || typeof window.fetch !== "function") return;
    if ((window.fetch as unknown as Record<string, boolean>)[INSTALLED_MARK]) return;
    const rawFetch = window.fetch.bind(window);
    const sbOrigin = supabaseOrigin();
    const isCallScreen = () => {
      try {
        return isCallScreenPathForNetworkHealth(window.location?.pathname ?? "");
      } catch {
        return true;
      }
    };
    const deps: NetworkHealthDeps & { isCallScreen: () => boolean } = {
      isCallScreen,
      rawFetch,
      checkUrl: () =>
        resolveConnectivityCheckUrl({
          platform: resolveCapacitorShellPlatform(),
          userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
        }),
      now: () => Date.now(),
      stallMs: NAVIGATION_STALL_DEADLINE_MS,
      hiddenSerial: () => hiddenSerial,
      isHidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
    };
    window.fetch = wrapFetchWithNetworkHealth(rawFetch, {
      ...deps,
      isObserved: isObservedDibayRequest,
      env: () => ({ pageOrigin: window.location.origin, supabaseOrigin: sbOrigin }),
    });
    const isVisible = () => typeof document !== "undefined" && document.visibilityState === "visible";
    /** 휴대폰 문제 상태·보임·통화 화면 아님일 때만 다시 판정 반복(§7-7·13) */
    const startVisibleRecheck = () => {
      if (isDeviceNetworkProblem(state) && isVisible() && !isCallScreen()) void recheckWhileTroubledVisible(deps);
    };
    /** `online`·네이티브 복귀 확인 — 끝났는데 아직 휴대폰 문제면 반복을 이어 붙인다(§7-12) */
    const verifyThenContinue = () => {
      probeSpent = false; // 기기가 다시 붙음 — 다음 DIBAY 실패에서 다시 판정한다
      void verifyAfterOnline(deps).then((finished) => {
        if (finished) startVisibleRecheck();
      });
    };
    if (deviceReportsOffline()) setState("device_offline", "device");
    window.addEventListener("offline", () => setState("device_offline", "device"));
    window.addEventListener("online", verifyThenContinue);
    window.addEventListener(NATIVE_NETWORK_AVAILABLE_EVENT, verifyThenContinue);
    const onHide = () => {
      hiddenSerial += 1;
      troubledRecheckRun += 1; // 숨김 → 다시 판정 순서 중단
    };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") onHide();
      else {
        /**
         * 새 배포 확인이 지금 web-version 을 보낼 차례면 그 결과(관찰)에 맡긴다 — 같은 순간 2건 방지(§7-11).
         * 숨김 시간은 그 모듈이 자기 숨김 기록으로 잰다 — 여기서 따로 재면 pagehide·첫 숨김 기준이 달라 판단이 어긋난다(재감사 결함 9).
         */
        if (!isResumeWebVersionCheckImminent()) void recheckWhileTroubled(deps);
        startVisibleRecheck();
      }
    });
    // 휴대폰 문제 상태로 바뀌면(보이는 동안) 다시 판정 순서 시작 — 결함 9 · §7-7
    subscribeNetworkHealth(startVisibleRecheck);
  } catch {
    /* 설치 실패 → 기존 fetch 그대로 */
  }
}

/**
 * 화면 안 오류 문구 — 그 실패의 값으로 고른다(§3-3). 기기·DIBAY 를 아직 가르지 못했으면 기존 공통 문구.
 * 반환값은 카탈로그 키.
 */
export function networkFailureMessageKey(
  failure: unknown
): "net_device_offline" | "net_device_unstable" | "net_dibay_unreachable" | "net_dibay_error" | "common_network_error" {
  const kind = classifyRequestFailure(failure);
  if (kind === "server") return "net_dibay_error";
  if (deviceReportsOffline()) return "net_device_offline";
  if (kind === "network" || kind === "timeout") {
    if (state === "device_offline") return "net_device_offline";
    if (state === "device_unstable") return "net_device_unstable";
    if (state === "dibay_unreachable") return "net_dibay_unreachable";
  }
  return "common_network_error";
}

/**
 * 다시 보임 때 새 배포 확인(`web-version-resume`)이 web-version 을 곧 보낼지 — 그 모듈이 등록한다(순환 import 방지).
 * 등록 전·모를 때는 false(즉시 다시 판정 유지).
 */
let resumeWebVersionCheckImminent: (() => boolean) | null = null;

export function registerResumeWebVersionCheckPredicate(fn: (() => boolean) | null): void {
  resumeWebVersionCheckImminent = fn;
}

function isResumeWebVersionCheckImminent(): boolean {
  if (!resumeWebVersionCheckImminent) return false;
  try {
    return resumeWebVersionCheckImminent() === true;
  } catch {
    return false;
  }
}

/** 시험 전용 — 기록 시계 */
export function __setNetworkHealthNoticeClockForTest(fn: (() => number) | null): void {
  noticeNow = fn ?? (() => Date.now());
}

/** 시험 전용 */
export function __resetNetworkHealthForTest(): void {
  state = "ok";
  probeSpent = false;
  probeInFlight = false;
  recheckInFlight = false;
  hiddenSerial = 0;
  onlineVerifyRun = 0;
  troubledRecheckRun = 0;
  lastCause = null;
  pendingTroubleCause = "network";
  listeners.clear();
  noticeEpisode = null;
  noticeNow = () => Date.now();
  resumeWebVersionCheckImminent = null;
}
