"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { Profile } from "@/lib/types/profile";
import { getCurrentUser } from "@/lib/auth/get-current-user";
import {
  resolveClientMembership,
  type ClientMembershipResolution,
} from "@/lib/auth/resolve-client-profile-session";
import { TEST_AUTH_CHANGED_EVENT } from "@/lib/auth/test-auth-store";
import { subscribeSupabaseProfileCache } from "@/lib/auth/supabase-profile-cache";
import {
  ensureSessionHealthy,
  subscribeDibayAuthStateChange,
} from "@/lib/auth/dibay-session-manager";

export type ClientMembershipState =
  | { status: "checking" }
  | { status: "guest" }
  | { status: "member"; profile: Profile };

type MembershipStoreSnapshot = {
  state: ClientMembershipState;
  /** checking + 재시도 소진(마지막 원인이 일시 장애) — 화면은 오류·다시 시도를 그린다 */
  recoveryFailed: boolean;
  revision: number;
};

/** 마지막 미확정(checking) 결과의 원인 — "recovering" 만 서버가 세션 없음을 알린 경우 */
type MembershipUnsettledCause = "loading" | "recovering";

/**
 * P0-1 membership recovery retry 계약 (auth-recovery-failed terminal):
 * - 동일 recovery cycle 자동 재시도 최대 3회, exponential backoff 1.5s → 3s → 6s (+jitter)
 * - 3회 실패 → terminal(auth-recovery-failed): 자동 timer 재시도 금지
 *   (UI 상태명은 기존 "checking" 재사용 — 새 전역 상태 시스템 금지 계약)
 * - terminal 시 마지막 원인이 "recovering"(서버 세션 없음)이면 guest, 일시 장애("loading"·예외)면
 *   checking + recoveryFailed — 로그인 사용자를 네트워크 장애로 비회원 처리하지 않는다
 * - 새 recovery cycle 은 명시 이벤트에서만: SIGNED_IN·TOKEN_REFRESHED 성공·
 *   online 복귀·visibility hidden→visible·명시적 auth 변경(TEST_AUTH_CHANGED_EVENT)
 * - mount/remount 만으로 실패 카운터를 초기화하지 않는다 (module 단위 유지)
 * - 정상 guest(확정 비로그인)는 재시도 대상이 아니며 terminal 로 취급하지 않는다
 */
const MEMBERSHIP_RETRY_BACKOFF_MS = [1_500, 3_000, 6_000] as const;
const MEMBERSHIP_RETRY_JITTER_MAX_MS = 200;
const MEMBERSHIP_MAX_RETRY_ATTEMPTS = MEMBERSHIP_RETRY_BACKOFF_MS.length;

let storeSnapshot: MembershipStoreSnapshot = {
  state: { status: "checking" },
  recoveryFailed: false,
  revision: 0,
};
let lastUnsettledCause: MembershipUnsettledCause = "loading";
let inflight: Promise<ClientMembershipState> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

let recoveryGeneration = 0;
let recoveryAttempt = 0;
let recoveryTerminal = false;
let recoveryCycleStartedAt = 0;

function logMembershipRecovery(
  marker:
    | "auth_membership_recovery_start"
    | "auth_membership_recovery_retry"
    | "auth_membership_recovery_terminal"
    | "auth_membership_recovery_reset",
  detail?: Record<string, unknown>,
): void {
  if (typeof console === "undefined" || typeof console.info !== "function") return;
  try {
    console.info(
      `[${marker}]`,
      JSON.stringify({
        at: Date.now(),
        recoveryGeneration,
        attempt: recoveryAttempt,
        maxAttempts: MEMBERSHIP_MAX_RETRY_ATTEMPTS,
        pathname: typeof location !== "undefined" ? location.pathname : null,
        online: typeof navigator !== "undefined" ? navigator.onLine : null,
        visibilityState: typeof document !== "undefined" ? document.visibilityState : null,
        elapsedMs: recoveryCycleStartedAt > 0 ? Date.now() - recoveryCycleStartedAt : 0,
        ...detail,
      }),
    );
  } catch {
    console.info(`[${marker}]`);
  }
}

function membershipFromCache(): ClientMembershipState {
  const cached = getCurrentUser();
  if (cached?.id) return { status: "member", profile: cached };
  return { status: "checking" };
}

/** 비회원 확정 시각 — 이 시간 안에 붙는 화면은 다시 확인하지 않는다(한 목록의 카드 묶음) */
let guestSettledAt = 0;
const GUEST_RECHECK_AFTER_MS = 30_000;

function publish(state: ClientMembershipState, recoveryFailed = false): void {
  if (state.status === "guest" && storeSnapshot.state.status !== "guest") guestSettledAt = Date.now();
  storeSnapshot = { state, recoveryFailed, revision: storeSnapshot.revision + 1 };
  listeners.forEach((listener) => listener());
}

/** terminal(재시도 소진) 상태의 화면 표시 — 서버 세션 없음만 guest, 일시 장애는 확인 실패 */
function settleTerminalMembership(): void {
  if (storeSnapshot.state.status !== "checking") return;
  if (lastUnsettledCause === "recovering") {
    publish({ status: "guest" });
  } else if (!storeSnapshot.recoveryFailed) {
    publish({ status: "checking" }, true);
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    // 마지막 구독자 unmount — pending retry timer cleanup (계약: unmount 시 timer 제거)
    if (listeners.size === 0 && retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };
}

function getSnapshot(): MembershipStoreSnapshot {
  /**
   * 확인 중인데 프로필 캐시가 이미 회원이면 그 자리에서 회원으로 — 구독(전역 리스너)이 붙기 전에 캐시가 찬 경우도
   * 첫 화면이 「확인 중」을 거치지 않는다. 그래서 화면이 `getCurrentUser()` 로 보충 읽기를 하지 않아도 된다
   * (관심이웃 전체 수정 설계 v2 §6 내정보 5곳). 같은 캐시 값이면 같은 객체를 돌려준다(useSyncExternalStore 안정 계약).
   */
  if (storeSnapshot.state.status === "checking") {
    const cached = getCurrentUser();
    if (cached?.id) {
      storeSnapshot = { state: { status: "member", profile: cached }, recoveryFailed: false, revision: storeSnapshot.revision + 1 };
    }
  }
  return storeSnapshot;
}

async function resolveMembershipState(source: string): Promise<ClientMembershipState> {
  const cached = getCurrentUser();
  if (cached?.id) return { status: "member", profile: cached };

  const health = await ensureSessionHealthy(`membership:${source}`);
  if (health.phase === "loading" || health.phase === "recovering") {
    lastUnsettledCause = health.phase;
    return { status: "checking" };
  }
  if (health.ok === false && health.terminal) {
    return { status: "guest" };
  }
  if (health.phase === "terminal_guest") {
    return { status: "guest" };
  }

  const resolved: ClientMembershipResolution = await resolveClientMembership(source);
  return resolved;
}

/** member/guest 확정 — 현재 cycle 종료, 카운터 정리 (terminal 아님) */
function clearRecoveryCycleOnSettled(): void {
  recoveryAttempt = 0;
  recoveryTerminal = false;
  recoveryCycleStartedAt = 0;
}

function scheduleMembershipRetry(source: string): void {
  if (retryTimer || recoveryTerminal) return;
  if (recoveryAttempt >= MEMBERSHIP_MAX_RETRY_ATTEMPTS) {
    recoveryTerminal = true;
    logMembershipRecovery("auth_membership_recovery_terminal", { source, cause: lastUnsettledCause });
    settleTerminalMembership();
    return;
  }
  const delayMs =
    MEMBERSHIP_RETRY_BACKOFF_MS[recoveryAttempt] +
    Math.floor(Math.random() * MEMBERSHIP_RETRY_JITTER_MAX_MS);
  recoveryAttempt += 1;
  logMembershipRecovery(
    recoveryAttempt === 1 ? "auth_membership_recovery_start" : "auth_membership_recovery_retry",
    { source, delayMs },
  );
  retryTimer = setTimeout(() => {
    retryTimer = null;
    inflight = null;
    void ensureMembershipResolved(source);
  }, delayMs);
}

function ensureMembershipResolved(source: string, opts?: { force?: boolean }): Promise<ClientMembershipState> {
  const cachedState = membershipFromCache();
  if (cachedState.status === "member") {
    clearRecoveryCycleOnSettled();
    if (storeSnapshot.state.status !== "member") publish(cachedState);
    return Promise.resolve(cachedState);
  }
  /**
   * 비회원 확정은 화면이 붙을 때마다 다시 확인하지 않는다 — 카드 100장 목록이 마운트마다 확인 중→비회원으로 두 번 다시 그리고
   * 세션 확인을 다시 돌리던 것(설계 v2 §6 「이미 확정이면 즉시 반환」 · PR-B 재감사 B5). 로그인·세션 변경은 아래 명시 이벤트가 force 로 다시 확인한다.
   * 단 `GUEST_RECHECK_AFTER_MS` 가 지나면 다음 화면이 붙을 때 다시 확인 — 프로필 읽기 일시 실패가 비회원으로 굳지 않게(2차 재감사 1번).
   */
  if (!opts?.force && storeSnapshot.state.status === "guest" && Date.now() - guestSettledAt < GUEST_RECHECK_AFTER_MS) {
    return Promise.resolve(storeSnapshot.state);
  }

  if (inflight) return inflight;

  // terminal(auth-recovery-failed) — mount/remount 로는 새 resolve 를 시작하지 않는다.
  if (recoveryTerminal) {
    settleTerminalMembership();
    return Promise.resolve(storeSnapshot.state);
  }
  // backoff 대기 중 remount — timer 가 예정한 재시도를 기다린다 (즉시 재호출 금지).
  if (retryTimer) return Promise.resolve(storeSnapshot.state);

  if (recoveryCycleStartedAt <= 0) recoveryCycleStartedAt = Date.now();
  publish({ status: "checking" });
  inflight = resolveMembershipState(source)
    .then((next) => {
      publish(next);
      if (next.status === "checking") {
        scheduleMembershipRetry(source);
      } else {
        clearRecoveryCycleOnSettled();
      }
      return next;
    })
    .catch(() => {
      lastUnsettledCause = "loading";
      publish({ status: "checking" });
      scheduleMembershipRetry(source);
      return { status: "checking" } as const;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** 명시 이벤트에서만 새 recovery cycle 시작 (generation 증가·카운터 초기화) */
function beginNewMembershipRecoveryCycle(reason: string): void {
  recoveryGeneration += 1;
  recoveryAttempt = 0;
  recoveryTerminal = false;
  recoveryCycleStartedAt = 0;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  inflight = null;
  logMembershipRecovery("auth_membership_recovery_reset", { reason });
}

function resetMembershipStoreForAuthChange(reason: string): void {
  beginNewMembershipRecoveryCycle(reason);
  const cached = getCurrentUser();
  if (cached?.id) {
    publish({ status: "member", profile: cached });
    return;
  }
  void ensureMembershipResolved(reason, { force: true });
}

/** online/visible 복귀 — terminal 상태였을 때만 새 cycle 1회 재개 */
function resumeMembershipRecoveryIfTerminal(reason: string): void {
  if (!recoveryTerminal) return;
  beginNewMembershipRecoveryCycle(reason);
  void ensureMembershipResolved(reason, { force: true });
}

/** 확인 실패 화면의 [다시 시도] — 명시 사용자 이벤트로 새 recovery cycle 1회 */
export function retryClientMembershipRecovery(reason: string): void {
  bindGlobalAuthListener();
  resumeMembershipRecoveryIfTerminal(`user_retry:${reason}`);
}

let authListenerBound = false;
let authListenerTeardowns: Array<() => void> = [];

function bindGlobalAuthListener(): void {
  if (authListenerBound || typeof window === "undefined") return;
  authListenerBound = true;

  const onTestAuthChanged = () => {
    resetMembershipStoreForAuthChange("client-membership-store");
  };
  window.addEventListener(TEST_AUTH_CHANGED_EVENT, onTestAuthChanged);

  const onOnline = () => resumeMembershipRecoveryIfTerminal("online");
  window.addEventListener("online", onOnline);

  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      resumeMembershipRecoveryIfTerminal("visibility_visible");
    }
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  /**
   * 프로필 캐시가 바뀌면 회원 상태를 맞춘다 — 캐시를 채우고 신호를 보내지 않는 경로(세션 프로필 확인·회원 정보 새로고침·접근 확인)도
   * 화면이 「확인 중」에 머물지 않게(관심이웃 전체 수정 설계 v2 §5-1 · 주소로 바로 연 화면이 회원 정보를 빈 값으로 들던 결함).
   * 화면의 effect 는 `profile.id` 에만 의존해야 한다 — 프로필 수정마다 새 객체가 온다.
   */
  const unsubscribeProfileCache = subscribeSupabaseProfileCache(() => {
    const cached = getCurrentUser();
    /** 비워짐(로그아웃)은 다루지 않는다 — 캐시를 비우는 곳(`auth-session-immediate`·`client-session-wipe`)이 모두
     * `TEST_AUTH_CHANGED_EVENT` 를 보내 위 처리기가 맡는다(두 번 확인하지 않게 — 재감사 M7). */
    if (!cached?.id) return;
    const cur = storeSnapshot.state;
    if (cur.status === "member" && cur.profile === cached) return;
    publish({ status: "member", profile: cached });
  });

  const unsubscribeAuthEvents = subscribeDibayAuthStateChange((event, session) => {
    if ((event === "SIGNED_IN" || event === "TOKEN_REFRESHED") && session?.user?.id) {
      resetMembershipStoreForAuthChange(`auth_event:${event}`);
    }
  });

  authListenerTeardowns = [
    () => window.removeEventListener(TEST_AUTH_CHANGED_EVENT, onTestAuthChanged),
    () => window.removeEventListener("online", onOnline),
    () => document.removeEventListener("visibilitychange", onVisibilityChange),
    unsubscribeAuthEvents,
    unsubscribeProfileCache,
  ];
}

/**
 * 서버 렌더·hydration 첫 렌더 = 「확인 중」(서버 HTML 과 같게) — 그 직후 `getSnapshot`(프로필 캐시 회원 승격 포함)으로 다시 그린다.
 * 예전엔 서버 스냅샷도 `getSnapshot` 이라, 서버 본문 화면(홈·라운지 글)에서 기기에 회원 캐시가 있으면 hydration 불일치(검색 감사 S2).
 * hydration 이 아닌 클라이언트 렌더(앱 안 이동)는 React 가 `getSnapshot` 만 쓰므로 바뀌지 않는다.
 */
const SERVER_MEMBERSHIP_SNAPSHOT: MembershipStoreSnapshot = {
  state: { status: "checking" },
  recoveryFailed: false,
  revision: 0,
};
const getServerSnapshot = (): MembershipStoreSnapshot => SERVER_MEMBERSHIP_SNAPSHOT;

export function useClientMembershipState(source: string): ClientMembershipState {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    bindGlobalAuthListener();
    void ensureMembershipResolved(source);
  }, [source]);

  return snapshot.state;
}

/**
 * 지금 보는 회원 id — 회원 상태 SSOT 에서 id 만 꺼낸다(확인 중·비회원이면 null).
 * 화면이 그릴 때 회원 id 가 필요하면 `getCurrentUser()` 를 한 번 읽지 말고 이것을 쓴다 — 캐시가 늦게 차도 다시 그린다
 * (관심이웃 전체 수정 설계 v2 §6 · 주소로 바로 연 화면이 회원 정보를 빈 값·"me"·"session" 키로 들던 결함).
 * 문자열이라 프로필 수정(새 객체)마다 effect 가 다시 돌지 않는다.
 */
export function useClientMemberId(source: string): string | null {
  const state = useClientMembershipState(source);
  return state.status === "member" ? state.profile.id : null;
}

/**
 * 회원별 목록 캐시 키의 「보는 사람」 부분 (관심이웃 전체 수정 설계 v2 §6 · PR-B 재감사 B4).
 * - 회원: 회원 id · 비회원 확정: "guest"(불러와서 서버의 로그인 필요 응답을 따른다)
 * - 확인 중: null(목록 훅은 키가 없으면 기다림 — 확인 중 키로 불렀다가 회원 키로 또 부르는 2회 요청 없음)
 * - 확인 재시도 소진: "unresolved"(무한 로딩 금지 — 서버 쿠키 판정으로 불러온다)
 * 예전 `getCurrentUser()?.id ?? "session"`: 첫 렌더 한 번 읽어 회원이 확인돼도 "session" 키에 머물렀다.
 */
export function useClientViewerCacheKey(source: string): string | null {
  const id = useClientMemberId(source);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  if (id) return id;
  if (snapshot.state.status === "guest") return "guest";
  if (snapshot.recoveryFailed) return "unresolved";
  return null;
}

/** checking 중 재시도 소진(일시 장애) 여부 — 확인 실패 + 다시 시도 표시용 */
export function useClientMembershipRecoveryFailed(): boolean {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  return snapshot.state.status === "checking" && snapshot.recoveryFailed;
}

/** Stage 2 — boot flight 와 membership resolve 병렬 (shell render 는 차단하지 않음). */
export function primeMembershipOnBoot(): Promise<ClientMembershipState> {
  bindGlobalAuthListener();
  return ensureMembershipResolved("app_boot");
}

/** vitest — recovery 상태 관찰 (제품 코드에서 사용 금지) */
export function peekClientMembershipRecoveryForTests(): {
  generation: number;
  attempt: number;
  terminal: boolean;
  hasTimer: boolean;
  state: ClientMembershipState;
  recoveryFailed: boolean;
} {
  return {
    generation: recoveryGeneration,
    attempt: recoveryAttempt,
    terminal: recoveryTerminal,
    hasTimer: retryTimer != null,
    state: storeSnapshot.state,
    recoveryFailed: storeSnapshot.recoveryFailed,
  };
}

/** vitest — store 구독 (unmount cleanup 검증용) */
export function subscribeClientMembershipStoreForTests(listener: () => void): () => void {
  return subscribe(listener);
}

/** vitest reset */
export function resetClientMembershipStateForTests(): void {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  inflight = null;
  listeners.clear();
  storeSnapshot = { state: { status: "checking" }, recoveryFailed: false, revision: 0 };
  guestSettledAt = 0;
  lastUnsettledCause = "loading";
  recoveryGeneration = 0;
  recoveryAttempt = 0;
  recoveryTerminal = false;
  recoveryCycleStartedAt = 0;
  authListenerTeardowns.forEach((teardown) => {
    try {
      teardown();
    } catch {
      /* ignore */
    }
  });
  authListenerTeardowns = [];
  authListenerBound = false;
}
