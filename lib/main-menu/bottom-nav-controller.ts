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
 */
import { NAVIGATION_STALL_DEADLINE_MS, navigationStallTarget } from "@/lib/net/navigation-stall-policy";
import {
  expireStalledRscNavigations,
  hasRscNavigationHeldForConnectivity,
} from "@/lib/net/rsc-navigation-deadline.client";
import { noteNavigationStall } from "@/lib/telemetry/entry-telemetry.client";
import { CONNECTIVITY_RESTORED_EVENT } from "@/lib/net/connectivity-restored-event";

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
  /** 경로가 그대로인 동안의 다시 누름 = 같은 멈춤 — 처음 누른 시각을 유지한다(감사 F2) */
  const startedAt =
    prev.phase === "showing" && prev.fromPath != null && fromPath != null && prev.fromPath === fromPath
      ? prev.startedAt
      : input.now;
  return { phase: "showing", id: lastId + 1, tabId: input.tabId, ...t, fromPath, startedAt };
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
let isWaitingForConnectivity: () => boolean = () =>
  hasRscNavigationHeldForConnectivity() || (typeof navigator !== "undefined" && navigator.onLine === false);
/** 연결 복귀 신호 구독(1회) — 시험에서 바꿔 끼운다 */
let subscribeReconnectOnce: (listener: () => void) => void = (listener) => {
  if (typeof window === "undefined") return;
  window.addEventListener(CONNECTIVITY_RESTORED_EVENT, listener, { once: true });
};
let reconnectListenerArmed = false;

/** 연결이 돌아온 순간부터 다시 8초 — 다시 보낸 이동 요청을 바로 끊지 않게(독립 재감사 3) */
function onConnectivityRestoredForWatchdog(): void {
  reconnectListenerArmed = false;
  if (state.phase !== "showing") return;
  state = { ...state, startedAt: Date.now() };
  armWatchdog();
}
type WatchdogReport = { waitedMs: number; path: string; result: "rsc_aborted" | "doc_nav" };
/** 감시 작동 계측 — 시험에서 바꿔 끼운다. result = 진행 중 이동 요청을 끊었는지(rsc_aborted) · 직접 문서 이동했는지(doc_nav) */
let reportWatchdog: (info: WatchdogReport) => void = ({ waitedMs, path, result }) =>
  noteNavigationStall("nav_watchdog", { waitedMs, target: navigationStallTarget(path), result }, { reloadFollows: true });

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
  if (waiting) {
    state = { ...state, startedAt: Date.now() };
    if (!reconnectListenerArmed) {
      reconnectListenerArmed = true;
      try {
        subscribeReconnectOnce(onConnectivityRestoredForWatchdog);
      } catch {
        reconnectListenerArmed = false;
      }
    }
    armWatchdog();
    return;
  }
  const href = state.href;
  const path = state.path;
  const waitedMs = Date.now() - state.startedAt;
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
    reportWatchdog({ waitedMs, path, result: expired ? "rsc_aborted" : "doc_nav" });
  } catch {
    /* 계측 실패는 무시 */
  }
  if (!expired) documentNavigate(href);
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
  emit(next);
  armWatchdog();
  return (next as BottomNavShowingTarget).id;
}

/** Next 경로 확정 때 — 목표 경로면 끝 */
export function settleBottomNavForLocation(pathname: string | null): void {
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
  subscribeReconnectOnce?: (listener: () => void) => void;
}): void {
  clearWatchdog();
  state = { phase: "idle", lastSettledId: 0 };
  listeners.clear();
  documentNavigate =
    opts?.documentNavigate ??
    ((href) => {
      if (typeof window !== "undefined") window.location.replace(href);
    });
  expireInflightNavigation = opts?.expireInflightNavigation ?? (() => false);
  reportWatchdog = opts?.reportWatchdog ?? (() => {});
  isWaitingForConnectivity = opts?.isWaitingForConnectivity ?? (() => false);
  subscribeReconnectOnce = opts?.subscribeReconnectOnce ?? (() => {});
  reconnectListenerArmed = false;
}
