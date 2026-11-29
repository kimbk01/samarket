/**
 * 관리자 종 — 「새로 읽기」 조정기 (창 하나 기준). 새로 읽기(`?fresh=1`)는 **이 조정기만** 내보낸다.
 *
 * 규칙 (설계 docs/audit/admin-dashboard-refresh-entry-design-2026-11-29.md 결정 4 · 재감사 2~4차):
 * 1. 동시에 나가는 새로 읽기는 늘 1개 이하. 진행 중에 요청이 오면 합치지 않고, 끝난 뒤 1번 더 읽는다
 *    (진행 중 읽기는 그 요청 전에 시작돼 새 변경을 못 담았을 수 있다 → 「덮였다」 판정은 실제로 새로 시작한 읽기만).
 * 2. 처리 직후(`action`) = 바로 읽는다(진행 중이면 끝난 직후). 사람이 누른 동작이라 기다리게 하지 않는다.
 * 3. 실시간 신호(`signal`) = 마지막 읽기(처리 직후 읽기 포함) 뒤 `minGapMs` 가 지나야 읽는다.
 *    간격 안 신호는 간격이 끝날 때 1번(여러 신호는 합친다). 그때 신호 뒤에 시작한 읽기가 이미 있으면 건너뛴다.
 *    → 실시간으로 하는 읽기는 창마다 `minGapMs` 에 최대 1번 (main 의 5초 응답 캐시와 같은 상한), 신호는 놓치지 않는다.
 * 4. 처리 1번이 부르는 읽기 = 바로 1번 + (같은 처리로 온 실시간 신호가 그 뒤에 오면) 간격 끝 1번.
 *    main 은 5초 응답 캐시로 1번이었지만, 그 대가로 5초 안에 온 다른 변경을 75초 뒤 주기 조회까지 놓쳤다.
 *    신호가 같은 처리 때문인지 다른 변경인지 창에서 알 수 없으므로, 놓치지 않는 쪽(최대 1번 더)을 택한다.
 * 5. 타이머가 늦게 돌아도 간격을 다시 확인한다. 바로 읽을 때는 예약된 끝 읽기를 지운다.
 * 6. 정리(`dispose`) 뒤에는 읽지 않는다. `resume` 으로 다시 붙는다(StrictMode 정리→재실행).
 */
export const ADMIN_BELL_REALTIME_MIN_GAP_MS = 5_000;

export type AdminBellRealtimeThrottle = {
  /** 실시간 신호·알림 변경 1번 */
  trigger: () => void;
  /** 이 창의 처리 직후 — 바로 새로 읽기 (진행 중이면 끝난 직후). 그 읽기가 끝나면 풀린다 */
  action: () => Promise<void>;
  /** 화면 정리 — 예약 취소·이후 읽기 없음·기다리는 처리 풀어 줌 */
  dispose: () => void;
  /** 다시 붙음 */
  resume: () => void;
};

export function createAdminBellRealtimeThrottle(input: {
  run: () => Promise<unknown> | void;
  minGapMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}): AdminBellRealtimeThrottle {
  const gap = input.minGapMs ?? ADMIN_BELL_REALTIME_MIN_GAP_MS;
  const now = input.now ?? (() => Date.now());
  const setTimer = input.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = input.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));

  /** 마지막으로 실제 읽기를 시작한 시각 */
  let lastStartAt = Number.NEGATIVE_INFINITY;
  /** 아직 반영 안 된(마지막 읽기 시작 뒤) 신호가 있는가 */
  let signalPending = false;
  let trailing: unknown = null;
  let inFlight = false;
  /** 진행 중에 처리 요청이 옴 → 끝난 직후 바로 */
  let actionQueued = false;
  /** 다음에 시작하는 읽기가 끝나면 풀어 줄 처리들 */
  let waitersForNext: Array<() => void> = [];
  let stopped = false;

  const clearTrailing = () => {
    if (trailing != null) clearTimer(trailing);
    trailing = null;
  };

  const releaseAll = () => {
    const w = waitersForNext;
    waitersForNext = [];
    for (const r of w) r();
  };

  /** 신호 반영 차례 판정 — 진행 중이 아니고 신호가 남았을 때만 */
  const settleSignal = () => {
    if (stopped || inFlight || !signalPending) return;
    const wait = lastStartAt + gap - now();
    if (wait <= 0) {
      start();
      return;
    }
    if (trailing == null) {
      trailing = setTimer(() => {
        trailing = null;
        settleSignal(); // 늦게 돌아도 간격·신호를 다시 확인한다
      }, wait);
    }
  };

  function start() {
    if (stopped) return;
    clearTrailing();
    lastStartAt = now();
    signalPending = false; // 이 읽기가 지금까지의 신호를 담는다(시작 뒤 조회)
    inFlight = true;
    const waiters = waitersForNext;
    waitersForNext = [];
    const done = () => {
      inFlight = false;
      for (const r of waiters) r();
      if (stopped) return;
      if (actionQueued) {
        actionQueued = false;
        start();
        return;
      }
      settleSignal();
    };
    let r: unknown;
    try {
      r = input.run();
    } catch {
      done();
      return;
    }
    if (r && typeof (r as { then?: unknown }).then === "function") {
      void (r as Promise<unknown>).then(done, done);
    } else {
      done();
    }
  }

  return {
    trigger() {
      if (stopped) return;
      signalPending = true;
      settleSignal(); // 진행 중이면 끝난 뒤 done → settleSignal
    },
    action() {
      if (stopped) return Promise.resolve();
      return new Promise<void>((resolve) => {
        waitersForNext.push(resolve);
        if (inFlight) {
          actionQueued = true;
          return;
        }
        start();
      });
    },
    dispose() {
      stopped = true;
      clearTrailing();
      actionQueued = false;
      releaseAll();
    },
    resume() {
      stopped = false;
    },
  };
}
