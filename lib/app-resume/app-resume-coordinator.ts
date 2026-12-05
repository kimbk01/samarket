/**
 * 복귀 조정자 (장시간 실행·앱 복귀 개선 2026-11-09 B · `docs/dibay-app-entry-resume-hard-lock.md` H5 방향).
 *
 * 책임: 「앱이 다시 보였다」는 신호를 한 곳에서 받아 **복귀 1회(epoch)** 로 정리하고, 등록된 작업을 실행한다.
 * - 신호: `visibilitychange` · `pageshow`(bfcache 복원) · Capacitor `appStateChange`. 같은 복귀에 여러 신호가 와도 1회.
 * - 숨김 시간(`hiddenMs`)을 잰다 — 작업마다 「이만큼 숨겨졌을 때만」 조건(`minHiddenMs`)을 둘 수 있다.
 * - 레인: `ui`(보이는 즉시 동기 — 인증·온라인·idle 을 기다리지 않음, `auth: "none"` 만) / `auth`(즉시 병렬) /
 *   `background`(메인 스레드 idle 뒤, 내 통화가 있으면 건너뜀). `ui` 는 화면 상태만 다시 맞추는 작업용(하단 탭 계약 v2 · 2026-11-15).
 *
 * P0-C 인증 FAIL-CLOSED (Owner 4단계 C 2026-11-09):
 * - 세션 판정 결과 6종(fresh·refreshed·pending·invalid·guest·error)으로 작업의 `auth` 등급별 실행·보류·취소.
 *   - `required`: fresh·refreshed 만 실행 · pending·error 보류 · invalid·guest 취소.
 *   - `optional`(세션이 있으면 그 세션으로 나가는 요청 — 예: 하단 탭 RSC 프리페치): fresh·refreshed·guest 실행 ·
 *     pending·error 보류 · invalid 취소.
 *   - `none`(공개): 세션과 무관하게 실행(세션 판정도 하지 않음).
 * - 보류는 같은 epoch 의 첫 세션 이벤트(`noteSessionEvent`: 갱신·로그인)에 **1회** 다시 판정 — 실행 아니면 폐기(다음 복귀에서 다시).
 * - 같은 epoch·같은 작업 ID 는 최대 1회 실행(재시도 중복 방지).
 * - 세션 변경(로그아웃·계정 전환)·다시 숨김 → epoch abort → 보류 큐 폐기.
 * - 조정자 작업은 화면을 막지 않는다(배경) → 무한 대기 없음. 재시도는 이벤트 1회 → 무한 재시도·폭주 없음.
 *
 * 하지 않는 것: 기존 전역 복귀 리스너 이관(도메인별 승인), 통화 경로, 강제 새로고침·고정 지연·재시도 루프,
 * 3-2a fetch 관문(Amendment 7) 동작 변경.
 *
 * 연결 복귀 (2026-12-03 · 설계 `docs/audit/resume-network-recovery-audit-2026-12-03.md` §5-2 D1 · Owner 「PR A 구현」):
 * - `noteReconnected(source)` — 「연결이 돌아왔다」 신호(`online`·안내 띠 정상 복귀·네이티브). 작업이 `triggers` 에
 *   `"reconnect"` 를 넣었을 때만 받는다. 기본값 `["resume"]` → 기존 작업은 동작 무변경.
 * - 숨김 중에 온 신호는 다음 보임(복귀 epoch)에 함께 실행한다.
 * - 진행 중인 연결 복귀 실행이 있으면 새 신호는 **1개만 미뤄** 그 실행이 끝난 뒤 1번 더 돈다(감사 2차 §7-10 · 2026-12-05 —
 *   최대 28초 걸리는 다시 읽기 동안 온 신호를 버려 그 뒤 실패한 화면이 안 살아나던 결함). 미룬 신호는 최대 1개.
 * - 해제된 작업은 실행하지 않는다(감사 2차 §7-9 — 실패 화면이 정상으로 풀려 해제한 뒤 늦게 도는 다시 읽기 방지).
 * - 같은 작업 ID 가 이미 실행 중이면(복귀·연결 복귀가 겹침) 다시 부르지 않는다.
 * - 연결 복귀에는 `ui` 레인·숨김 시간 조건을 쓰지 않는다. 보류(defer) 작업은 다음 복귀로 넘긴다(폐기).
 *
 * 복귀 관문 (2026-12-04 · 설계 `app-entry-reaudit-2026-12-04` 10-4 7번 · Owner 「1단계 구현」):
 * - `waitForResumeGate`(선택) — 복귀(resume) 실행의 `auth`·`background` 작업은 이 관문이 끝난 뒤 시작한다.
 *   브라우저 연결은 새 배포 확인 결과를 기다린다(상한 있음) — 새로고침할 문서에서 복귀 요청이 먼저 나갔다 버려지지 않게(H3).
 *   `ui` 레인·연결 복귀(reconnect) 실행은 기다리지 않는다.
 *
 * 이 파일은 DOM 을 직접 만지지 않는 순수 코어다. 브라우저 연결은 `app-resume-coordinator.client.ts`.
 */

export type AppResumeLane = "ui" | "auth" | "background";
export type AppResumeAuthRequirement = "required" | "optional" | "none";
export type AppResumeSessionOutcome = "fresh" | "refreshed" | "pending" | "invalid" | "guest" | "error";
export type TaskDecision = "run" | "defer" | "cancel";
/** resume = 앱이 다시 보임 · reconnect = 연결이 돌아옴 */
export type AppResumeTrigger = "resume" | "reconnect";

export type AppResumeContext = {
  /** 복귀 순번 (문서 수명 내 1부터) */
  epoch: number;
  /** 숨겨져 있던 시간. 모르면 null (예: bfcache 복원) */
  hiddenMs: number | null;
  /** 다시 숨겨지거나 로그아웃·계정 전환이면 abort */
  signal: AbortSignal;
  /** 이 복귀를 연 첫 신호 */
  source: string;
  /** 실행 시점 세션 판정 (`auth: "none"` 작업은 판정하지 않으므로 "fresh" 로 전달) */
  session: AppResumeSessionOutcome;
  /** 이 실행을 연 신호 종류 */
  trigger: AppResumeTrigger;
};

export type AppResumeTask = {
  id: string;
  lane: AppResumeLane;
  /** 인증 등급 — 등록 시 반드시 명시. */
  auth: AppResumeAuthRequirement;
  /** 이 시간 이상 숨겨졌을 때만 실행. 숨김 시간을 모르면(null) 실행(보수적 — 오래 숨겨졌을 수 있음). */
  minHiddenMs?: number;
  /** 받을 신호. 기본 `["resume"]`. 연결 복귀까지 받으려면 `"reconnect"` 를 넣는다. */
  triggers?: readonly AppResumeTrigger[];
  run: (ctx: AppResumeContext) => void | Promise<void>;
};

export type AppResumeDecisionInfo = {
  epoch: number;
  taskId: string;
  session: AppResumeSessionOutcome;
  decision: TaskDecision;
  phase: "resume" | "session_event";
};

export type AppResumeCoordinatorDeps = {
  now: () => number;
  /** 세션 판정 — 상한 있는 Promise(실패해도 resolve) */
  resolveSession: () => Promise<AppResumeSessionOutcome>;
  /** 메인 스레드 idle 대기 — 상한 있는 Promise */
  waitForIdle: (signal: AbortSignal) => Promise<void>;
  isOnline: () => boolean;
  /** 다음 `online` 까지 대기 (abort 시 resolve) */
  waitForOnline: (signal: AbortSignal) => Promise<void>;
  hasOwnLiveCall: () => boolean;
  /** 복귀(resume) 실행의 작업 시작 전 관문 — 상한 있는 Promise(실패해도 resolve). 없으면 바로 시작 */
  waitForResumeGate?: (signal: AbortSignal) => Promise<void>;
  onTaskError?: (taskId: string, error: unknown) => void;
  onDecision?: (info: AppResumeDecisionInfo) => void;
};

export type AppResumeCoordinator = {
  register: (task: AppResumeTask) => () => void;
  noteHidden: (source: string) => void;
  noteVisible: (source: string) => void;
  /** 연결 복귀 신호 — `triggers` 에 "reconnect" 가 있는 작업만 실행 */
  noteReconnected: (source: string) => void;
  /** 세션 갱신·로그인 이벤트 — 현재 epoch 의 보류 작업을 1회 다시 판정 */
  noteSessionEvent: (kind: "refreshed" | "signed_in") => void;
  /** 로그아웃·계정 전환 — 진행 중 복귀 작업·보류 큐 취소 */
  abortCurrent: (reason: string) => void;
  /** 테스트·계측용 */
  getState: () => { epoch: number; hidden: boolean; running: boolean; deferred: number };
};

export function decideTask(auth: AppResumeAuthRequirement, session: AppResumeSessionOutcome): TaskDecision {
  if (auth === "none") return "run";
  if (session === "fresh" || session === "refreshed") return "run";
  if (session === "pending" || session === "error") return "defer";
  if (session === "invalid") return "cancel";
  return auth === "optional" ? "run" : "cancel"; // guest
}

function hasTrigger(task: AppResumeTask, trigger: AppResumeTrigger): boolean {
  return (task.triggers ?? ["resume"]).includes(trigger);
}

function shouldRunForHidden(task: AppResumeTask, hiddenMs: number | null): boolean {
  const min = task.minHiddenMs ?? 0;
  if (min <= 0) return true;
  if (hiddenMs === null) return true;
  return hiddenMs >= min;
}

type EpochState = {
  epoch: number;
  hiddenMs: number | null;
  source: string;
  trigger: AppResumeTrigger;
  /** 복귀 epoch 에서 숨김 중 받은 연결 복귀 신호도 함께 처리 */
  includeReconnect: boolean;
  controller: AbortController;
  executed: Set<string>;
  deferred: AppResumeTask[];
  deferredConsumed: boolean;
  running: boolean;
};

export function createAppResumeCoordinator(
  deps: AppResumeCoordinatorDeps,
  initial: { visible: boolean }
): AppResumeCoordinator {
  const tasks = new Map<string, AppResumeTask>();
  let epoch = 0;
  let hidden = !initial.visible;
  let hiddenAt: number | null = hidden ? deps.now() : null;
  let current: EpochState | null = null;
  let currentReconnect: EpochState | null = null;
  let pendingReconnect = false;
  /** 연결 복귀 실행 중 온 신호 — 최대 1개 미뤄 끝난 뒤 1번 더(§7-10) */
  let queuedReconnectSource: string | null = null;
  /**
   * 지금 실행 중인 작업 ID → 그 실행의 상태. 복귀·연결 복귀 실행이 겹쳐도 같은 작업은 동시에 1번만.
   * 이미 취소된(숨김·로그아웃) 실행은 겹침으로 보지 않는다 — 얼어붙은 이전 실행이 새 복귀를 막지 않게(독립 재감사 F4).
   */
  const inFlight = new Map<string, EpochState>();

  const abortState = (st: EpochState | null) => {
    if (!st) return;
    if (!st.controller.signal.aborted) st.controller.abort();
    st.deferred = [];
  };

  const abortCurrent = () => {
    abortState(current);
    current = null;
  };

  const abortReconnect = () => {
    abortState(currentReconnect);
    currentReconnect = null;
  };

  const runOne = async (st: EpochState, task: AppResumeTask, session: AppResumeSessionOutcome) => {
    if (st.controller.signal.aborted) return;
    if (st.executed.has(task.id)) return;
    /** 해제된(또는 같은 ID 로 다시 등록된) 작업은 건너뜀 — §7-9 */
    if (tasks.get(task.id) !== task) return;
    const running = inFlight.get(task.id);
    if (running && running !== st && !running.controller.signal.aborted) return;
    st.executed.add(task.id);
    inFlight.set(task.id, st);
    try {
      await task.run({
        epoch: st.epoch,
        hiddenMs: st.hiddenMs,
        signal: st.controller.signal,
        source: st.source,
        session,
        trigger: st.trigger,
      });
    } catch (error) {
      deps.onTaskError?.(task.id, error);
    } finally {
      if (inFlight.get(task.id) === st) inFlight.delete(task.id);
    }
  };

  const wantsTask = (st: EpochState, t: AppResumeTask): boolean => {
    if (t.lane === "ui") return false;
    if (st.trigger === "reconnect") return hasTrigger(t, "reconnect");
    if (hasTrigger(t, "resume") && shouldRunForHidden(t, st.hiddenMs)) return true;
    return st.includeReconnect && hasTrigger(t, "reconnect");
  };

  const runLanes = async (st: EpochState, list: AppResumeTask[], session: AppResumeSessionOutcome) => {
    const authTasks = list.filter((t) => t.lane === "auth");
    const bgTasks = list.filter((t) => t.lane === "background");
    const authRun = Promise.all(authTasks.map((t) => runOne(st, t, session)));
    const bgRun = (async () => {
      if (bgTasks.length === 0) return;
      await deps.waitForIdle(st.controller.signal);
      if (st.controller.signal.aborted) return;
      if (deps.hasOwnLiveCall()) return;
      await Promise.all(bgTasks.map((t) => runOne(st, t, session)));
    })();
    await Promise.all([authRun, bgRun]);
  };

  const dispatch = async (st: EpochState) => {
    st.running = true;
    try {
      const all = [...tasks.values()].filter((t) => wantsTask(st, t));
      if (all.length === 0) return;

      if (!deps.isOnline()) {
        await deps.waitForOnline(st.controller.signal);
        if (st.controller.signal.aborted) return;
      }

      if (st.trigger === "resume" && deps.waitForResumeGate) {
        try {
          await deps.waitForResumeGate(st.controller.signal);
        } catch {
          /* 관문 실패 = 그대로 진행 */
        }
        if (st.controller.signal.aborted) return;
      }

      const publicTasks = all.filter((t) => t.auth === "none");
      const sessionTasks = all.filter((t) => t.auth !== "none");
      const publicRun = runLanes(st, publicTasks, "fresh");

      let sessionRun: Promise<void> = Promise.resolve();
      if (sessionTasks.length > 0) {
        sessionRun = (async () => {
          const session = await deps.resolveSession();
          if (st.controller.signal.aborted) return;
          const toRun: AppResumeTask[] = [];
          for (const t of sessionTasks) {
            const decision = decideTask(t.auth, session);
            deps.onDecision?.({ epoch: st.epoch, taskId: t.id, session, decision, phase: "resume" });
            if (decision === "run") toRun.push(t);
            else if (decision === "defer" && st.trigger === "resume") st.deferred.push(t);
          }
          await runLanes(st, toRun, session);
        })();
      }
      await Promise.all([publicRun, sessionRun]);
    } finally {
      st.running = false;
      if (st.trigger === "reconnect" && currentReconnect === st && queuedReconnectSource !== null) {
        const source = queuedReconnectSource;
        queuedReconnectSource = null;
        if (!st.controller.signal.aborted && !hidden) startReconnect(source);
      }
    }
  };

  const startReconnect = (source: string) => {
    abortReconnect();
    const st = newState("reconnect", null, source, false);
    currentReconnect = st;
    void dispatch(st);
  };

  const newState = (trigger: AppResumeTrigger, hiddenMs: number | null, source: string, includeReconnect: boolean): EpochState => ({
    epoch,
    hiddenMs,
    source,
    trigger,
    includeReconnect,
    controller: new AbortController(),
    executed: new Set(),
    deferred: [],
    deferredConsumed: false,
    running: false,
  });

  return {
    register(task) {
      tasks.set(task.id, task);
      return () => {
        if (tasks.get(task.id) === task) tasks.delete(task.id);
      };
    },
    noteHidden(_source) {
      if (hidden) return;
      hidden = true;
      hiddenAt = deps.now();
      abortCurrent();
      abortReconnect();
      /** 미뤄 둔 연결 복귀 신호는 다음 보임에 함께 실행 */
      if (queuedReconnectSource !== null) {
        pendingReconnect = true;
        queuedReconnectSource = null;
      }
    },
    noteVisible(source) {
      // 같은 보이는 구간의 중복 신호(visibilitychange + appStateChange + pageshow)는 무시.
      // bfcache 복원도 그 전에 pagehide·hidden 을 거치므로 같은 규칙으로 1회만 연다.
      if (!hidden) return;
      const now = deps.now();
      const hiddenMs = hiddenAt !== null ? Math.max(0, now - hiddenAt) : null;
      hidden = false;
      hiddenAt = null;
      abortCurrent();
      epoch += 1;
      const st = newState("resume", hiddenMs, source, pendingReconnect);
      pendingReconnect = false;
      current = st;
      /** `ui` 레인 — 보이는 즉시, 같은 호출 안에서 (인증 판정·온라인 대기·idle 없음). 공개 작업만 허용 */
      for (const t of tasks.values()) {
        if (t.lane !== "ui" || t.auth !== "none" || !hasTrigger(t, "resume") || !shouldRunForHidden(t, hiddenMs)) continue;
        void runOne(st, t, "fresh");
      }
      void dispatch(st);
    },
    noteReconnected(source) {
      if (hidden) {
        pendingReconnect = true;
        return;
      }
      if (currentReconnect && !currentReconnect.controller.signal.aborted && currentReconnect.running) {
        queuedReconnectSource = source; // 최대 1개 — 끝난 뒤 1번 더
        return;
      }
      startReconnect(source);
    },
    noteSessionEvent(_kind) {
      const st = current;
      if (!st || st.controller.signal.aborted) return;
      if (st.deferredConsumed || st.deferred.length === 0) return;
      st.deferredConsumed = true; // epoch 당 1회
      const list = st.deferred;
      st.deferred = [];
      void (async () => {
        const session = await deps.resolveSession();
        if (st.controller.signal.aborted) return;
        const toRun: AppResumeTask[] = [];
        for (const t of list) {
          const d = decideTask(t.auth, session);
          // 두 번째 판정에서도 미확정이면 폐기(cancel) — 다음 복귀에서 다시. 루프 없음.
          const decision: TaskDecision = d === "run" ? "run" : "cancel";
          deps.onDecision?.({ epoch: st.epoch, taskId: t.id, session, decision, phase: "session_event" });
          if (decision === "run") toRun.push(t);
        }
        await runLanes(st, toRun, session);
      })();
    },
    abortCurrent(_reason) {
      abortCurrent();
      abortReconnect();
      pendingReconnect = false;
      queuedReconnectSource = null;
    },
    getState() {
      return { epoch, hidden, running: current?.running ?? false, deferred: current?.deferred.length ?? 0 };
    },
  };
}
