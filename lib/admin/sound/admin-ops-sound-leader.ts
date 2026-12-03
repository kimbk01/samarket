/**
 * 관리자 운영 알림 「담당 탭」 — 관리자 탭 여러 개 중 한 탭만 운영 알림음을 내고 실시간 구독을 연다.
 * 감사 SD1·SD3 (docs/audit/admin-full-audit-2026-12-03.md §5-1 · Owner 「1단계 시작」 2026-12-03).
 *
 * - 회원 소리 담당(`notification-sound` 범위·`leader-tab-coordinator`)과 분리된 관리자 전용 담당이다.
 * - 담당은 브라우저 Web Locks(`navigator.locks`) 한 개로 정한다 — 탭이 살아 있는 동안 한 탭만 잡고,
 *   닫히면 기다리던 다음 탭이 이어받는다(시간 초과·타이머 지연에 흔들리지 않음).
 * - 담당 탭은 5초마다 「살아 있음·소리 잠금 풀림」을 알린다. 보이는 탭은 다음일 때만 담당을 가져온다:
 *   ① 담당 소식이 20초 넘게 끊김(iPad 처럼 숨은 탭이 멈춘 경우) ② 담당 탭 소리가 막혀 있고 이 탭은 풀려 있음.
 *   숨어 있어도 살아 있는 담당(데스크톱)은 그대로 둔다 — 탭을 바꿀 때마다 담당·실시간 채널이 오가지 않게(재감사 A).
 *   여러 탭이 동시에 가져오지 않게 가져오기 전 0~1초 기다렸다 다시 판단한다(재감사 C).
 * - Web Locks 가 없는 브라우저는 이 탭이 담당(지금까지와 같은 1탭 동작).
 */

export const ADMIN_OPS_SOUND_LOCK_NAME = "samarket:admin-ops-sound-leader";
const STATE_CHANNEL_NAME = "samarket:admin-ops-leader-state";
export const ADMIN_OPS_LEADER_HEARTBEAT_MS = 5_000;
/** 담당 소식이 이만큼 끊기면 멈춘 것으로 본다. 데스크톱 숨은 탭 타이머(크롬 5분 뒤 1분 간격)보다 짧아 그때는 1번 넘어갈 수 있음. */
export const ADMIN_OPS_LEADER_STALE_MS = 20_000;
/** 처음 열 때 이만큼 지나도 잠금도 담당 소식도 없으면 「담당 아님」으로 확정해 알린다 */
const DECIDE_TIMEOUT_MS = 1_500;
const STEAL_JITTER_MS = 1_000;
const YIELD_REQUEUE_MS = 30_000;

type LockManagerLike = {
  request: (
    name: string,
    options: { mode?: "exclusive"; steal?: boolean; signal?: AbortSignal },
    callback: (lock: unknown) => Promise<void>
  ) => Promise<unknown>;
};

type StateMsg =
  | { v: 1; type: "leader-state"; tabId: string; audioReady: boolean }
  | { v: 1; type: "leader-query" };

type Listener = (isLeader: boolean) => void;

export type AdminOpsLeaderInfo = { audioReady: boolean | null };

export type AdminOpsLeaderEnv = {
  locks: LockManagerLike | null;
  createChannel: (name: string) => BroadcastChannel | null;
  isVisible: () => boolean;
  addVisibilityListener: (cb: () => void) => () => void;
  tabId: string;
  now?: () => number;
  random?: () => number;
};

/**
 * 보이는 탭이 담당을 가져올지.
 * - 담당이 멈춤(소식 20초 넘게 없음) → 가져온다.
 * - 담당 탭 소리가 막혀 있고 이 탭 소리는 풀려 있음 → 가져온다.
 */
export function shouldStealAdminOpsLeader(input: {
  selfVisible: boolean;
  selfIsLeader: boolean;
  leaderStale: boolean;
  leaderAudioReady?: boolean | null;
  selfAudioReady?: boolean;
}): boolean {
  if (!input.selfVisible || input.selfIsLeader) return false;
  if (input.leaderStale) return true;
  return input.leaderAudioReady === false && input.selfAudioReady === true;
}

function defaultEnv(): AdminOpsLeaderEnv | null {
  if (typeof window === "undefined") return null;
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManagerLike }) : null;
  return {
    locks: nav?.locks && typeof nav.locks.request === "function" ? nav.locks : null,
    createChannel: (name) => {
      try {
        return typeof BroadcastChannel === "function" ? new BroadcastChannel(name) : null;
      } catch {
        return null;
      }
    },
    isVisible: () => document.visibilityState === "visible",
    addVisibilityListener: (cb) => {
      document.addEventListener("visibilitychange", cb);
      window.addEventListener("focus", cb);
      return () => {
        document.removeEventListener("visibilitychange", cb);
        window.removeEventListener("focus", cb);
      };
    },
    tabId:
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `admin-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  };
}

/** 담당 탭 선출 한 벌 (탭당 1개). 시험은 env 를 넣어 만든다. */
export function createAdminOpsLeaderElection(env: AdminOpsLeaderEnv) {
  const now = env.now ?? (() => Date.now());
  const random = env.random ?? (() => Math.random());
  let isLeader = env.locks ? false : true;
  /** 첫 판정(잠금 받음 / 다른 담당 소식 / 시간 초과) 전에는 구독자에게 알리지 않는다(재감사 5) */
  let decided = !env.locks;
  let stopped = false;
  /** 가장 최근 요청의 번호 — 이전 요청의 결과(거절·완료)는 무시한다(재감사 1) */
  let generation = 0;
  /** 가져오기를 보냈거나 기다리는 중 — 그동안 다시 가져오지 않는다 */
  let stealing = false;
  let stealTimer: ReturnType<typeof setTimeout> | null = null;
  let requeueTimer: ReturnType<typeof setTimeout> | null = null;
  /** 담당을 내려놓은 뒤 이 시각까지는 스스로 가져오지 않는다(재감사 3차 1) */
  let yieldedUntil = 0;
  let releaseHeld: (() => void) | null = null;
  let abort: AbortController | null = null;
  const startedAt = now();
  let lastLeaderSeenAt: number | null = null;
  let leaderAudioReady: boolean | null = null;
  let selfAudioReady = false;
  const listeners = new Set<Listener>();
  const infoListeners = new Set<(info: AdminOpsLeaderInfo) => void>();
  const channel = env.createChannel(STATE_CHANNEL_NAME);

  const emit = () => {
    if (!decided) return;
    for (const l of [...listeners]) l(isLeader);
  };
  const decide = () => {
    if (decided) return;
    decided = true;
    emit();
  };
  const emitInfo = () => {
    for (const l of [...infoListeners]) l({ audioReady: leaderAudioReady });
  };
  const announce = () => {
    if (!isLeader || !channel) return;
    try {
      channel.postMessage({ v: 1, type: "leader-state", tabId: env.tabId, audioReady: selfAudioReady } satisfies StateMsg);
    } catch {
      /* ignore */
    }
  };
  const setLeader = (next: boolean) => {
    if (isLeader === next) {
      decide();
      return;
    }
    isLeader = next;
    if (next) announce();
    if (!decided) decided = true;
    emit();
  };

  const request = (steal: boolean) => {
    const locks = env.locks;
    if (!locks || stopped) return;
    const gen = ++generation;
    abort?.abort();
    const ctrl = steal ? null : new AbortController();
    abort = ctrl;
    if (steal) stealing = true;
    const opts = steal ? { mode: "exclusive" as const, steal: true } : { mode: "exclusive" as const, signal: ctrl!.signal };
    /** 이 요청이 실제로 잠금을 잡았는가 — 잡지 못하고 취소된 대기 요청이 새 담당을 덮어쓰지 않게 */
    let held = false;
    let myRelease: (() => void) | null = null;
    void locks
      .request(ADMIN_OPS_SOUND_LOCK_NAME, opts, () => {
        if (stopped || gen !== generation) return Promise.resolve();
        held = true;
        if (steal) stealing = false;
        /** 다시 담당이 됐으면 내려놓은 뒤 예약한 다시 줄 서기는 필요 없다 — 지금 요청 번호를 바꾸지 않게(재감사 3차 1) */
        if (requeueTimer) {
          clearTimeout(requeueTimer);
          requeueTimer = null;
        }
        setLeader(true);
        return new Promise<void>((resolve) => {
          myRelease = resolve;
          releaseHeld = resolve;
        });
      })
      .then(
        () => {
          /** 스스로 놓음(멈춤·양보) — 지금 요청일 때만 */
          if (held && gen === generation) setLeader(false);
        },
        () => {
          if (steal && !held && gen === generation) stealing = false;
          /** 대기 취소·지난 요청 — 아무것도 하지 않는다 */
          if (!held || gen !== generation) return;
          /** 다른 탭이 가져감(steal) — 담당을 내려놓고 다시 줄을 선다 */
          if (releaseHeld === myRelease) releaseHeld = null;
          setLeader(false);
          if (!stopped) request(false);
        }
      );
  };

  const leaderStale = (): boolean => {
    if (lastLeaderSeenAt == null) return now() - startedAt > ADMIN_OPS_LEADER_STALE_MS;
    return now() - lastLeaderSeenAt > ADMIN_OPS_LEADER_STALE_MS;
  };

  const wantsSteal = (): boolean =>
    !stopped &&
    !stealing &&
    now() >= yieldedUntil &&
    shouldStealAdminOpsLeader({
      selfVisible: env.isVisible(),
      selfIsLeader: isLeader,
      leaderStale: leaderStale(),
      leaderAudioReady,
      selfAudioReady,
    });

  const evaluateSteal = () => {
    if (stealTimer || !wantsSteal()) return;
    stealTimer = setTimeout(() => {
      stealTimer = null;
      if (wantsSteal()) request(true);
    }, Math.floor(random() * STEAL_JITTER_MS));
  };

  const onVisibility = () => {
    if (isLeader) {
      announce();
      return;
    }
    evaluateSteal();
  };

  const onMessage = (ev: MessageEvent) => {
    const d = ev.data as Partial<StateMsg> | null;
    if (!d || d.v !== 1) return;
    if (d.type === "leader-state" && typeof d.tabId === "string" && d.tabId !== env.tabId) {
      lastLeaderSeenAt = now();
      leaderAudioReady = d.audioReady === true;
      decide();
      emitInfo();
      /** 재감사 3 — 담당 소식이 오면 그 자리에서 다시 판단(소리 막힌 담당이면 가져옴) */
      evaluateSteal();
      return;
    }
    if (d.type === "leader-query") announce();
  };

  channel?.addEventListener("message", onMessage);
  const offVisibility = env.addVisibilityListener(onVisibility);
  /** 담당 = 살아 있음 알림, 담당 아님 = 담당 멈춤 확인 (5초마다) */
  const tick = setInterval(() => {
    if (isLeader) announce();
    else evaluateSteal();
  }, ADMIN_OPS_LEADER_HEARTBEAT_MS);
  const decideTimer = env.locks ? setTimeout(decide, DECIDE_TIMEOUT_MS) : null;
  if (env.locks) {
    request(false);
    try {
      channel?.postMessage({ v: 1, type: "leader-query" } satisfies StateMsg);
    } catch {
      /* ignore */
    }
  }

  return {
    isLeader: () => isLeader,
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      if (decided) listener(isLeader);
      return () => listeners.delete(listener);
    },
    subscribeInfo(listener: (info: AdminOpsLeaderInfo) => void): () => void {
      infoListeners.add(listener);
      listener({ audioReady: leaderAudioReady });
      return () => infoListeners.delete(listener);
    },
    /** 이 탭 소리 잠금 상태 — 담당이면 알리고, 아니면 「소리 막힌 담당」을 가져올지 다시 판단 */
    setSelfAudioReady(ready: boolean): void {
      if (selfAudioReady === ready) return;
      selfAudioReady = ready;
      if (isLeader) announce();
      else evaluateSteal();
    },
    /**
     * 담당이 일을 할 수 없을 때(실시간 인증 실패) 담당을 내려놓는다 — 다른 탭이 이어받게(재감사 8).
     * 30초 뒤 다시 줄을 선다(탭이 하나뿐이면 그때 다시 담당).
     */
    yieldLeadership(): void {
      if (!isLeader || stopped) return;
      generation += 1;
      releaseHeld?.();
      releaseHeld = null;
      setLeader(false);
      yieldedUntil = now() + YIELD_REQUEUE_MS;
      if (requeueTimer) clearTimeout(requeueTimer);
      requeueTimer = setTimeout(() => {
        requeueTimer = null;
        if (isLeader || stealing || stopped) return;
        request(false);
      }, YIELD_REQUEUE_MS);
    },
    stop() {
      stopped = true;
      generation += 1;
      clearInterval(tick);
      if (decideTimer) clearTimeout(decideTimer);
      if (stealTimer) clearTimeout(stealTimer);
      if (requeueTimer) clearTimeout(requeueTimer);
      offVisibility();
      channel?.removeEventListener("message", onMessage);
      abort?.abort();
      releaseHeld?.();
      releaseHeld = null;
      try {
        channel?.close();
      } catch {
        /* ignore */
      }
      listeners.clear();
      infoListeners.clear();
    },
  };
}

type Election = ReturnType<typeof createAdminOpsLeaderElection>;
let shared: Election | null = null;
let sharedRefs = 0;
let testLeaderOverride: boolean | null = null;

function acquireShared(): Election | null {
  if (shared) {
    sharedRefs += 1;
    return shared;
  }
  const env = defaultEnv();
  if (!env) return null;
  shared = createAdminOpsLeaderElection(env);
  sharedRefs = 1;
  return shared;
}

function releaseShared(): void {
  sharedRefs -= 1;
  if (sharedRefs <= 0 && shared) {
    shared.stop();
    shared = null;
    sharedRefs = 0;
  }
}

/** 관리자 셸 수명 동안 담당 선출을 붙잡는다 (여러 부품이 불러도 1벌). 첫 판정 전에는 부르지 않는다. */
export function subscribeAdminOpsLeader(listener: Listener): () => void {
  if (testLeaderOverride != null) {
    listener(testLeaderOverride);
    return () => {};
  }
  const election = acquireShared();
  if (!election) {
    listener(true);
    return () => {};
  }
  const off = election.subscribe(listener);
  return () => {
    off();
    releaseShared();
  };
}

/** 담당 탭의 「소리 풀림」 소식 (이 탭이 담당이 아닐 때 띠 표시에 씀). */
export function subscribeAdminOpsLeaderInfo(listener: (info: AdminOpsLeaderInfo) => void): () => void {
  const election = acquireShared();
  if (!election) {
    listener({ audioReady: null });
    return () => {};
  }
  const off = election.subscribeInfo(listener);
  return () => {
    off();
    releaseShared();
  };
}

/** 이 탭 소리 잠금 상태를 담당 선출에 알린다. */
export function reportAdminOpsSelfAudioReady(ready: boolean): void {
  shared?.setSelfAudioReady(ready);
}

/** 담당을 내려놓는다(실시간 인증을 끝내 못 받은 담당 탭). */
export function yieldAdminOpsLeader(): void {
  shared?.yieldLeadership();
}

/** 지금 이 탭이 관리자 운영 알림 담당인가 (선출을 붙잡은 곳이 없으면 이 탭 = 담당). */
export function isAdminOpsLeaderNow(): boolean {
  if (testLeaderOverride != null) return testLeaderOverride;
  return shared ? shared.isLeader() : true;
}

/** @internal vitest */
export function __setAdminOpsLeaderForTests(value: boolean | null): void {
  testLeaderOverride = value;
  if (value === null && shared) {
    shared.stop();
    shared = null;
    sharedRefs = 0;
  }
}
