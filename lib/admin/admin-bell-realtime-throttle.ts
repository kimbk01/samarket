/**
 * 관리자 종 — 실시간 신호로 하는 「새로 읽기」 간격 제한 (창 하나 기준).
 *
 * - main 은 실시간 다시 읽기를 클라이언트 5초 응답 캐시로 묶었다 → 창마다 5초에 최대 1번이지만,
 *   5초 안에 온 두 번째 신호(새 건)는 그 캐시 응답을 받아 다음 주기 조회(75초)까지 숫자에 안 잡혔다.
 * - 여기서는 같은 상한(창마다 `minGapMs` 에 최대 1번)을 지키면서, 신호를 놓치지 않는다:
 *   - 간격 안 신호 → 간격이 끝날 때 1번 더 (여러 신호는 합친다).
 *   - 끝 읽기 때 앞 읽기가 아직 진행 중이면(응답이 느림) 합치지 않고, 그 읽기가 끝난 뒤 1번 더 읽는다
 *     (진행 중 읽기는 신호 전에 시작돼 그 신호의 변경을 못 담았을 수 있다).
 *   - 마지막 신호 뒤에 시작한 읽기가 이미 있으면(이 창의 처리 직후 읽기 `noteExternalRead` 포함) 끝 읽기를 건너뛴다.
 * - 설계: docs/audit/admin-dashboard-refresh-entry-design-2026-11-29.md 결정 4 보완 (재감사 2차 새 결함 1 · 3차 낮음 1·2).
 */
export const ADMIN_BELL_REALTIME_MIN_GAP_MS = 5_000;

export type AdminBellRealtimeThrottle = {
  /** 실시간 신호 1번 */
  trigger: () => void;
  /** 이 창이 따로 시작한 새로 읽기(처리 직후) — 그 뒤 끝 읽기가 같은 변경을 또 읽지 않게 */
  noteExternalRead: () => void;
  /** 화면 정리 — 예약 취소·이후 읽기 없음 */
  dispose: () => void;
  /** 다시 붙음(StrictMode 정리→재실행·재마운트) */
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
  /** 마지막으로 읽기를 시작한 시각 (이 객체의 읽기 + 바깥 읽기) */
  let lastReadStartAt = Number.NEGATIVE_INFINITY;
  /** 이 객체가 시작한 읽기만 — 간격 상한 판정용 */
  let lastRunAt = Number.NEGATIVE_INFINITY;
  let lastSignalAt = Number.NEGATIVE_INFINITY;
  let trailing: unknown = null;
  let pending = false;
  let rerunAfterPending = false;
  let stopped = false;

  /** 마지막 신호 뒤에 시작한 읽기가 있는가 */
  const signalCovered = () => lastReadStartAt >= lastSignalAt;

  const schedule = () => {
    if (trailing != null || stopped) return;
    const wait = Math.max(0, lastRunAt + gap - now());
    trailing = setTimer(onTrailing, wait);
  };

  const fire = () => {
    if (stopped) return;
    const t = now();
    lastRunAt = t;
    lastReadStartAt = t;
    let r: unknown;
    try {
      r = input.run();
    } catch {
      return;
    }
    /** 끝을 알려 주지 않는 읽기 = 바로 끝난 것으로 본다 */
    if (!r || typeof (r as { then?: unknown }).then !== "function") return;
    pending = true;
    void (r as Promise<unknown>)
      .catch(() => {})
      .then(() => {
        pending = false;
        if (!rerunAfterPending) return;
        rerunAfterPending = false;
        if (signalCovered()) return;
        if (now() - lastRunAt >= gap) fire();
        else schedule();
      });
  };

  function onTrailing() {
    trailing = null;
    if (stopped || signalCovered()) return;
    if (pending) {
      rerunAfterPending = true;
      return;
    }
    fire();
  }

  return {
    trigger() {
      if (stopped) return;
      lastSignalAt = now();
      if (now() - lastRunAt >= gap) {
        if (pending) {
          rerunAfterPending = true;
          return;
        }
        fire();
        return;
      }
      schedule();
    },
    noteExternalRead() {
      lastReadStartAt = now();
    },
    dispose() {
      stopped = true;
      if (trailing != null) clearTimer(trailing);
      trailing = null;
      rerunAfterPending = false;
    },
    resume() {
      stopped = false;
    },
  };
}
