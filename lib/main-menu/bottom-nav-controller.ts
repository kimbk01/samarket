/**
 * 하단 탭 컨트롤러 — 하단 탭의 「선택 표시 · 화면 교체 시점 · 실패 · 멈춤 대비」 단일 결정권자.
 * 계약: `lib/main-menu/main-bottom-nav-interaction-contract.ts` (v2, Owner 2026-11-15 승인 S1~S3).
 * 설계: `docs/design/bottom-nav-naver-ssot-audit-design-2026-11-15.md` §5.
 *
 * - 손을 뗀 순간(click) `beginBottomNavShowing` → `showing`. 같은 프레임에
 *   하단 탭 `[data-active]`(BottomNav) · 보관 화면 또는 뼈대(HubRetentionStack) · 셸 머리글(ConditionalAppShell)이 이 상태를 읽어 바뀐다.
 * - Next 경로가 목표로 확정되면 `settleBottomNavForLocation` → `idle`. 거부되면 `failBottomNavShowing` → `idle`(원래 탭으로).
 * - `showing` 이 `BOTTOM_NAV_SETTLE_WATCHDOG_MS` 안에 끝나지 않으면 그 이동을 문서 이동으로 1회 전환한다
 *   (Next 16.1.7 이동 요청에는 시간 제한이 없다 — `fetch-server-response.js` `createFetch` 에 signal 없음).
 *
 * 시계는 `Date.now()` — 기기 잠자기 동안에도 흐르므로 복귀 직후 감시가 바로 판정된다(S3 복귀 작업).
 *
 * 방치 후 멈춤 설계(`docs/audit/idle-menu-freeze-design-2026-11-22.md` §S3, Owner 「1단계 구현 승인」 2026-11-22):
 * - 경로가 그대로인 동안 다시 눌러도 **처음 누른 시각부터** 센다(예전: 누를 때마다 초기화 → 연타하면 영원히 못 빠져나옴, 감사 F2).
 * - 감시가 끝낼 때: 진행 중인 이동 요청이 있으면 그 요청을 중단해 Next 의 문서 이동 1회에 맡기고, 없으면 직접 문서 이동한다
 *   (이동 요청 상한 관문과 함께 문서 이동이 두 번 일어나지 않게). 감시 작동은 운영 계측 `nav_watchdog` 로 남긴다(감사 F3).
 *
 * 연결 복귀 보완 (설계 `app-entry-reaudit-2026-12-04` 10-4 1·3번 · Owner 「1단계 구현」 2026-12-04):
 * - 「인터넷 없음」은 `network-health` 단일 판정(`isInternetUnavailable`)만 본다(재감사 E3·중복).
 * - 보류된 이동을 **다시 보내는 순간**(`subscribeRscHeldRetry`)부터 8초를 센다 — 연결이 8초 안에 돌아와도 다시 보낸 이동을
 *   처음 누른 시각 기준으로 끊지 않는다(재감사 E1). 연결 복귀 신호 시각이 아니라 다시 보낸 시각이라 감시가 요청 상한보다
 *   먼저 끊어 문서 이동은 1번(1단계 독립 재감사 5). 구독은 문서당 1개.
 * - 「인터넷 없음」 기다림은 60초 상한 뒤 브라우저가 「연결됨」이면 끝낸다(네이티브 값이 굳은 망에서 갇힘 방지).
 *
 * 깜박임·멈춤 근본 수정 (설계 `app-resume-nav-flicker-design-2026-12-04` 1-2·1-3 · Owner 「승인, 구현」 2026-12-04):
 * - 1-2: 경로가 그대로인 동안 **다른 탭**을 누르면 그 순간부터 다시 센다 — 두 번째 탭의 정상 요청이 처음 누른 시각 기준으로
 *   2초 만에 끊기지 않게. 다시 세기는 한 묶음(감시 시작 ~ 정착)에 1번까지(A·B 번갈아 누르기로 끝없이 밀리지 않게 — F2 유지).
 *   같은 탭 연타는 처음 시각 유지.
 * - 1-3: 목표 허브의 보관 화면이 이미 보이는 중에 만료되면 문서 이동 대신 같은 주소로 화면 이동을 1번 다시 한다.
 *   순서 = (같은 경로 전체 미리받기 끊기) → 새 이동 먼저 → 그다음 옛 이동 요청 끊기. 먼저 끊으면 Next 가 그 실패로 문서 이동한다
 *   (`fetch-server-response.js` catch → MPA). 새 이동이 앞 이동을 버린 이동으로 만들어(`app-router-instance.js` discarded)
 *   옛 요청 실패는 적용되지 않는다. 다시 한 이동도 8초를 넘기면 그때 지금처럼 문서 이동.
 */
import { NAVIGATION_STALL_DEADLINE_MS, navigationStallTarget } from "@/lib/net/navigation-stall-policy";
import { hasPendingRouterTransition } from "@/lib/next/router-transition-tracker";
import {
  RSC_HELD_NAVIGATION_CAP_MS,
  abortPendingFullPrefetchBeforeNavigation,
  expireStalledRscNavigations,
  hasInflightRscNavigationRequest,
  hasPendingFullPrefetchFor,
  readSameOriginNetworkSnapshot,
  hasRscNavigationHeldForConnectivity,
  subscribeRscHeldRetry,
} from "@/lib/net/rsc-navigation-deadline.client";
import { noteNavigationStall } from "@/lib/telemetry/entry-telemetry.client";
import { browserSignalsOffline, isInternetUnavailable } from "@/lib/net/network-health.client";

export type BottomNavControllerPhase = "idle" | "showing";

export type BottomNavShowingTarget = {
  /** 이동 1회 식별 */
  id: number;
  tabId: string;
  /** 정규화된 목표 주소(경로+검색) */
  href: string;
  /** 목표 경로(검색 제외, 끝 슬래시 제거) */
  path: string;
  /** 목표 검색 문자열(`?` 제외) */
  search: string;
  /** 누른 순간의 경로 — 이 경로에서 벗어나면(목표든 아니든) 이 이동은 끝난다 */
  fromPath: string | null;
  startedAt: number;
  /** 한 묶음에서 다른 탭 누름으로 시계를 다시 센 횟수 — 1번까지(1-2) */
  restarts: number;
  /** 보관 화면이 보일 때 만료 → 화면 이동을 다시 했나(1-3, 1번까지) */
  retried: boolean;
  /** 누를 때 같은 경로 전체 미리받기를 끊었나(1-1) — 기록용 */
  prefetchAborted: boolean;
};

export type BottomNavControllerState =
  | { phase: "idle"; lastSettledId: number }
  | ({ phase: "showing" } & BottomNavShowingTarget);

/** 11-10 실측 최장(배포 직후 문서 이동) 2.5초의 3배 이상, 세션 확인 상한 12초보다 짧게 — 단일 정의 `navigation-stall-policy` */
export const BOTTOM_NAV_SETTLE_WATCHDOG_MS = NAVIGATION_STALL_DEADLINE_MS;

const BASE = "https://dibay.local";

function normalizePath(path: string): string {
  const p = path.trim().replace(/\/+$/, "");
  return p || "/";
}

export function parseBottomNavTarget(href: string): { href: string; path: string; search: string } {
  const u = new URL(href, BASE);
  const path = normalizePath(u.pathname);
  const search = u.searchParams.toString();
  return { href: search ? `${path}?${search}` : path, path, search };
}

/** 경로가 목표에 도착했는지 — 경로만 본다(메신저 `?section`·커뮤니티 복원 쿼리는 화면이 정함) */
export function isBottomNavTargetReached(target: Pick<BottomNavShowingTarget, "path">, pathname: string | null): boolean {
  if (!pathname) return false;
  return normalizePath(pathname) === target.path;
}

// ─── 순수 전이 (단위 시험 대상) ─────────────────────────────────────────────

export function reduceBegin(
  prev: BottomNavControllerState,
  input: { tabId: string; href: string; now: number; fromPath?: string | null }
): BottomNavControllerState {
  const t = parseBottomNavTarget(input.href);
  const lastId = prev.phase === "showing" ? prev.id : prev.lastSettledId;
  const fromPath = input.fromPath != null ? normalizePath(input.fromPath) : null;
  /** 경로가 그대로인 동안의 다시 누름 = 같은 멈춤(감사 F2) */
  const sameBundle =
    prev.phase === "showing" && prev.fromPath != null && fromPath != null && prev.fromPath === fromPath;
  if (!sameBundle) {
    return { phase: "showing", id: lastId + 1, tabId: input.tabId, ...t, fromPath, startedAt: input.now, restarts: 0, retried: false, prefetchAborted: false };
  }
  /** 다른 탭이면 그 순간부터 다시 센다 — 묶음당 1번까지(1-2). 같은 탭 연타·2번째 다른 탭부터는 처음 시각 유지 */
  const restart = prev.path !== t.path && prev.restarts < 1;
  return {
    phase: "showing",
    id: lastId + 1,
    tabId: input.tabId,
    ...t,
    fromPath,
    startedAt: restart ? input.now : prev.startedAt,
    restarts: restart ? prev.restarts + 1 : prev.restarts,
    /** 다른 탭이면 그 탭은 아직 다시 이동하지 않았다 */
    retried: prev.path !== t.path ? false : prev.retried,
    prefetchAborted: false,
  };
}

/**
 * 경로가 바뀌면 끝 — 목표에 도착했든, 그 사이 뒤로가기·다른 이동·서버 리다이렉트로 다른 곳에 갔든(그 이동이 이긴 것).
 * 다른 곳으로 갔는데 계속 `showing` 이면 목표 뼈대가 남고 8초 뒤 누른 탭으로 다시 불러오게 된다(2026-11-15 최종 점검).
 * 누른 순간의 경로(`fromPath`)를 모르면 목표 도착만 본다.
 */
export function reduceSettle(prev: BottomNavControllerState, pathname: string | null): BottomNavControllerState {
  if (prev.phase !== "showing") return prev;
  if (isBottomNavTargetReached(prev, pathname)) return { phase: "idle", lastSettledId: prev.id };
  if (pathname && prev.fromPath != null && normalizePath(pathname) !== prev.fromPath) {
    return { phase: "idle", lastSettledId: prev.id };
  }
  return prev;
}

export function reduceFail(prev: BottomNavControllerState, id?: number): BottomNavControllerState {
  if (prev.phase !== "showing") return prev;
  if (id != null && prev.id !== id) return prev;
  return { phase: "idle", lastSettledId: prev.id };
}

/** 감시 판정 — 시간이 지났고 아직 같은 이동이면 문서 이동 대상 */
export function shouldEscalateToDocumentNavigation(
  state: BottomNavControllerState,
  now: number,
  limitMs = BOTTOM_NAV_SETTLE_WATCHDOG_MS
): boolean {
  return state.phase === "showing" && now - state.startedAt >= limitMs;
}

// ─── 저장소 ────────────────────────────────────────────────────────────────

let state: BottomNavControllerState = { phase: "idle", lastSettledId: 0 };
const listeners = new Set<() => void>();
let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
/** 문서 이동 전환 — 시험에서 바꿔 끼운다 */
let documentNavigate: (href: string) => void = (href) => {
  if (typeof window !== "undefined") window.location.replace(href);
};
/** 진행 중인 이동 요청 중단(있으면 true) — 시험에서 바꿔 끼운다 */
let expireInflightNavigation: () => boolean = expireStalledRscNavigations;
/**
 * 인터넷 없음으로 기다리는 중인가 — 그동안 문서 이동하지 않는다(인터넷 없이 문서 이동 = 네이티브 오류 화면).
 * 설계 `app-entry-reaudit-2026-12-04` 설계 1. 시험에서 바꿔 끼운다.
 */
const defaultIsWaitingForConnectivity = (): boolean => hasRscNavigationHeldForConnectivity() || isInternetUnavailable();
let isWaitingForConnectivity: () => boolean = defaultIsWaitingForConnectivity;
/** 브라우저 신호만의 「인터넷 없음」 — 기다림 60초 상한 뒤 빠져나갈지 판정. 시험에서 바꿔 끼운다 */
let browserOffline: () => boolean = browserSignalsOffline;
/** 보류된 이동을 다시 보내는 순간 구독 — 시험에서 바꿔 끼운다 */
let subscribeHeldRetry: (listener: () => void) => () => void = subscribeRscHeldRetry;
let heldRetrySubscribed = false;
/** 이번 이동에서 「인터넷 없음」으로 기다리기 시작한 시각 */
let waitingSince: number | null = null;

/**
 * 보류된 이동을 다시 보내는 순간부터 다시 8초 — 다시 보낸 요청을 처음 누른 시각 기준으로 끊지 않게(독립 재감사 3 · 재감사 E1).
 * 감시 타이머가 그 요청의 상한 타이머보다 먼저 걸리므로 감시가 먼저 끊고 문서 이동은 1번(1단계 독립 재감사 5).
 */
function onHeldNavigationRetry(): void {
  if (state.phase !== "showing") return;
  state = { ...state, startedAt: Date.now() };
  waitingSince = null;
  armWatchdog();
}

function ensureHeldRetrySubscription(): void {
  if (heldRetrySubscribed) return;
  heldRetrySubscribed = true;
  try {
    subscribeHeldRetry(onHeldNavigationRetry);
  } catch {
    heldRetrySubscribed = false;
  }
}
type WatchdogReport = {
  waitedMs: number;
  path: string;
  result: "rsc_aborted" | "doc_nav" | "router_retry";
  /** 4단계 멈춤 상세 — 무엇을 기다렸나·진행 중 요청 수·마지막 성공 뒤 시간·누를 때 미리받기를 끊었나 */
  waitedOn?: "navigation" | "prefetch_head" | "after_head";
  inflight?: number | null;
  sinceOkMs?: number | null;
  prefetchAborted?: boolean;
};

/** 1-3 — 보관 화면이 보이는 중인가·같은 주소 화면 이동 다시 하기. 화면 쪽(`HubRetentionStack`)이 등록한다 */
type RetainedRetry = { isRetainedVisible: (path: string) => boolean; retry: (href: string) => void };
let retainedRetry: RetainedRetry | null = null;
export function registerBottomNavRetainedRetry(next: RetainedRetry): () => void {
  retainedRetry = next;
  return () => {
    if (retainedRetry === next) retainedRetry = null;
  };
}
/** 4단계 — 감시 기록에 넣을 요청 상태(동작 무관). 진행 중 이동 요청이 있으면 navigation, 미리받기 머리 전이면 prefetch_head, 둘 다 아니면 after_head */
function readWatchdogDetail(path: string, hadInflightNavigation: boolean): Pick<WatchdogReport, "waitedOn" | "inflight" | "sinceOkMs"> {
  try {
    const net = readSameOriginNetworkSnapshot();
    const waitedOn = hadInflightNavigation ? "navigation" : hasPendingFullPrefetchFor(path) ? "prefetch_head" : "after_head";
    return { waitedOn, inflight: net.inflight, sinceOkMs: net.sinceOkMs };
  } catch {
    return {};
  }
}

/** 하단 탭 커밋이 누를 때 같은 경로 전체 미리받기를 끊었으면 표시(기록용) */
export function markBottomNavPrefetchAborted(id: number): void {
  if (state.phase === "showing" && state.id === id) state = { ...state, prefetchAborted: true };
}

/** 1-3 시험용으로 바꿔 끼운다 */
let routerStateAtScreen: () => boolean = () => !hasPendingRouterTransition();
let abortPrefetchBeforeRetry: (path: string) => Promise<void> | null = abortPendingFullPrefetchBeforeNavigation;
/** 진행 중인 이동 요청이 있나(보류 제외) — 기록용 */
function hasInflightRscNavigationRequestNow(): boolean {
  try {
    return hasInflightRscNavigationRequest();
  } catch {
    return false;
  }
}
/** 감시 작동 계측 — 시험에서 바꿔 끼운다. result = 진행 중 이동 요청을 끊었는지(rsc_aborted) · 직접 문서 이동했는지(doc_nav) */
let reportWatchdog: (info: WatchdogReport) => void = ({ waitedMs, path, result, waitedOn, inflight, sinceOkMs, prefetchAborted }) =>
  noteNavigationStall(
    "nav_watchdog",
    { waitedMs, target: navigationStallTarget(path), result, waitedOn, inflight, sinceOkMs, prefetchAborted },
    /** 다시 이동(router_retry)은 문서를 다시 열지 않는다 — 회복 표시를 남기지 않는다 */
    { reloadFollows: result !== "router_retry" }
  );

function emit(next: BottomNavControllerState): void {
  if (next === state) return;
  state = next;
  for (const l of listeners) l();
}

function clearWatchdog(): void {
  if (watchdogTimer != null) {
    clearTimeout(watchdogTimer);
    watchdogTimer = null;
  }
}

function armWatchdog(): void {
  clearWatchdog();
  if (state.phase !== "showing") return;
  const remaining = Math.max(0, state.startedAt + BOTTOM_NAV_SETTLE_WATCHDOG_MS - Date.now());
  const id = state.id;
  watchdogTimer = setTimeout(() => {
    watchdogTimer = null;
    checkBottomNavWatchdog(id);
  }, remaining);
}

/** 감시 판정 실행 — 타이머·복귀 작업(S3)이 부른다 */
export function checkBottomNavWatchdog(expectedId?: number): void {
  if (state.phase !== "showing") return;
  if (expectedId != null && state.id !== expectedId) return;
  if (!shouldEscalateToDocumentNavigation(state, Date.now())) {
    armWatchdog();
    return;
  }
  /** 인터넷 없음 — 문서 이동하지 않고 연결 복귀를 기다린다. 시간 창을 새로 열어 복귀 뒤 다시 8초를 센다(요청 없음) */
  let waiting = false;
  try {
    waiting = isWaitingForConnectivity();
  } catch {
    waiting = false;
  }
  /**
   * 기다림 상한 60초(보류 상한과 같은 값): 그 뒤 브라우저가 「연결됨」이면 기다리지 않는다 — 네이티브 값이 굳은 망·
   * 확인 요청 결과가 남은 경우에도 탭이 「이동 중」에 갇히지 않게(1단계 독립 재감사 1·8).
   */
  if (waiting) {
    const now = Date.now();
    if (waitingSince == null) waitingSince = now;
    let offlineByBrowser = true;
    try {
      offlineByBrowser = browserOffline();
    } catch {
      offlineByBrowser = true;
    }
    /** 보류 중인 이동이 있으면 보류 상한(다시 보냄)에 맡긴다 — 감시가 먼저 문서 이동하고 보류도 다시 보내 2번 이동하지 않게(2차 재감사 C) */
    let heldNav = false;
    try {
      heldNav = hasRscNavigationHeldForConnectivity();
    } catch {
      heldNav = false;
    }
    if (now - waitingSince >= RSC_HELD_NAVIGATION_CAP_MS && !offlineByBrowser && !heldNav) waiting = false;
  }
  if (waiting) {
    state = { ...state, startedAt: Date.now() };
    armWatchdog();
    return;
  }
  const href = state.href;
  const path = state.path;
  const waitedMs = Date.now() - state.startedAt;
  /** 1-3 — 보관 화면이 이미 보이면 문서 이동 대신 같은 주소 화면 이동을 1번 다시 */
  let retainedVisible = false;
  try {
    /**
     * 재감사 지적 — 이동이 이미 시작돼 데이터를 기다리는 중이면(`router-transition-tracker`), 같은 주소 다시 이동은 그 멈춘 칸을 그대로 다시 쓰고
     * 옛 요청을 끊으면 Next 가 문서 이동으로 넘긴다. 그래서 다시 이동은 주소 반영 전 이동이 없을 때(이동이 버려졌거나 안 나감)만 한다.
     * 그 밖에는 아래 예전 경로(요청 중단 → 문서 이동 1번)로 간다.
     */
    retainedVisible =
      !state.retried && retainedRetry != null && retainedRetry.isRetainedVisible(path) && routerStateAtScreen();
  } catch {
    retainedVisible = false;
  }
  if (retainedVisible && retainedRetry) {
    const retry = retainedRetry.retry;
    const id = state.id;
    state = { ...state, startedAt: Date.now(), retried: true };
    armWatchdog();
    try {
      reportWatchdog({
        waitedMs,
        path,
        result: "router_retry",
        prefetchAborted: state.prefetchAborted,
        ...readWatchdogDetail(path, hasInflightRscNavigationRequestNow()),
      });
    } catch {
      /* 계측 실패는 무시 */
    }
    const run = () => {
      if (state.phase !== "showing" || state.id !== id) return;
      /** 진행 중인 이동이 없으므로(위 확인) 옛 요청을 끊지 않는다 — 새 이동만 보낸다 */
      try {
        retry(href);
      } catch {
        /* 다시 이동 실패 — 감시가 다음 만료 때 문서 이동 */
      }
    };
    let settle: Promise<void> | null = null;
    try {
      settle = abortPrefetchBeforeRetry(path);
    } catch {
      settle = null;
    }
    if (settle) void settle.then(run);
    else run();
    return;
  }
  const prefetchAborted = state.prefetchAborted;
  emit({ phase: "idle", lastSettledId: state.id });
  clearWatchdog();
  /** 진행 중인 이동 요청이 있으면 중단 → Next 가 그 이동을 문서 이동으로 1회 넘긴다. 없으면(머리는 왔는데 안 바뀜) 직접 */
  let expired = false;
  try {
    expired = expireInflightNavigation();
  } catch {
    expired = false;
  }
  /** 계측은 중단 결과를 안 뒤 · 문서 이동 전에 보낸다 (Next 의 문서 이동은 중단 뒤 비동기로 일어난다) */
  try {
    reportWatchdog({
      waitedMs,
      path,
      result: expired ? "rsc_aborted" : "doc_nav",
      prefetchAborted,
      ...readWatchdogDetail(path, expired),
    });
  } catch {
    /* 계측 실패는 무시 */
  }
  if (!expired) documentNavigate(href);
}

/** 마지막으로 시작한 하단 탭 이동의 목표(경로 + 검색) — 그 경로에 머무는 동안만 남고, 다른 경로로 가면 지운다 */
let lastBegunTarget: { path: string; href: string } | null = null;

/**
 * `loading.tsx` 단계 뼈대가 검색값을 알도록 — 지금 경로가 마지막 하단 탭 목표 경로와 같으면 그 주소(경로 + 검색), 아니면 경로만.
 * `loading.tsx` 는 `useSearchParams` 를 쓰지 않는다(정적 화면이 클라이언트 그림으로 바뀌는 것 방지 · 감사 C2).
 */
export function bottomNavTargetHrefForPath(pathname: string | null | undefined): string | null {
  if (pathname == null) return null;
  const p = normalizePath(pathname);
  return lastBegunTarget && lastBegunTarget.path === p ? lastBegunTarget.href : p;
}

export function getBottomNavControllerState(): BottomNavControllerState {
  return state;
}

export function subscribeBottomNavController(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const IDLE_SERVER_SNAPSHOT: BottomNavControllerState = { phase: "idle", lastSettledId: 0 };
export function getBottomNavControllerServerState(): BottomNavControllerState {
  return IDLE_SERVER_SNAPSHOT;
}

/**
 * 손을 뗀 순간 1회 — 선택 표시·화면 교체를 시작한다. 반환값 = 이동 id, 시작하지 않았으면 null.
 * 목표 경로가 지금 경로와 같으면(쿼리만 다른 이동) 경로 변경 신호가 오지 않으므로 시작하지 않는다.
 */
export function beginBottomNavShowing(input: { tabId: string; href: string; fromPath?: string | null }): number | null {
  const fromPath = input.fromPath ?? (typeof window !== "undefined" ? window.location.pathname : null);
  if (fromPath != null && parseBottomNavTarget(input.href).path === normalizePath(fromPath)) return null;
  const next = reduceBegin(state, { ...input, fromPath, now: Date.now() });
  const begun = next as BottomNavShowingTarget;
  lastBegunTarget = { path: begun.path, href: begun.href };
  emit(next);
  waitingSince = null;
  armWatchdog();
  /** 보류된 이동을 다시 보내는 순간을 듣는다 — 8초 안에 연결이 돌아와도 다시 보낸 이동을 처음 누른 시각 기준으로 끊지 않게(E1) */
  ensureHeldRetrySubscription();
  return (next as BottomNavShowingTarget).id;
}

/** Next 경로 확정 때 — 목표 경로면 끝 */
export function settleBottomNavForLocation(pathname: string | null): void {
  /** 목표 경로를 떠나면 지난 탭의 검색값을 버린다 — 나중에 다른 링크로 같은 경로에 와도 옛 검색값 뼈대를 그리지 않게 */
  if (lastBegunTarget && pathname != null && normalizePath(pathname) !== lastBegunTarget.path) lastBegunTarget = null;
  const next = reduceSettle(state, pathname);
  if (next !== state) {
    emit(next);
    clearWatchdog();
  }
}

/** 이동이 나가지 못함(잠금·로그인 거부 등) — 원래 탭으로 */
export function failBottomNavShowing(id?: number): void {
  const next = reduceFail(state, id);
  if (next !== state) {
    emit(next);
    clearWatchdog();
  }
}

export function isBottomNavShowing(): boolean {
  return state.phase === "showing";
}

/** 시험 전용 */
export function __resetBottomNavControllerForTest(opts?: {
  documentNavigate?: (href: string) => void;
  expireInflightNavigation?: () => boolean;
  reportWatchdog?: (info: WatchdogReport) => void;
  isWaitingForConnectivity?: () => boolean;
  subscribeHeldRetry?: (listener: () => void) => () => void;
  browserOffline?: () => boolean;
  routerStateAtScreen?: () => boolean;
  abortPrefetchBeforeRetry?: (path: string) => Promise<void> | null;
}): void {
  clearWatchdog();
  state = { phase: "idle", lastSettledId: 0 };
  lastBegunTarget = null;
  listeners.clear();
  documentNavigate =
    opts?.documentNavigate ??
    ((href) => {
      if (typeof window !== "undefined") window.location.replace(href);
    });
  expireInflightNavigation = opts?.expireInflightNavigation ?? (() => false);
  reportWatchdog = opts?.reportWatchdog ?? (() => {});
  isWaitingForConnectivity = opts?.isWaitingForConnectivity ?? (() => false);
  subscribeHeldRetry = opts?.subscribeHeldRetry ?? (() => () => {});
  browserOffline = opts?.browserOffline ?? (() => false);
  heldRetrySubscribed = false;
  waitingSince = null;
  retainedRetry = null;
  routerStateAtScreen = opts?.routerStateAtScreen ?? (() => true);
  abortPrefetchBeforeRetry = opts?.abortPrefetchBeforeRetry ?? (() => null);
}
