/**
 * 관리자 종 — 실시간 신호로 하는 「새로 읽기」 간격 제한 (창 하나 기준).
 *
 * - main 은 실시간 다시 읽기를 클라이언트 5초 응답 캐시로 묶었다 → 창마다 5초에 최대 1번이지만,
 *   5초 안에 온 두 번째 신호(새 건)는 그 캐시 응답을 받아 다음 주기 조회(75초)까지 숫자에 안 잡혔다.
 * - 여기서는 같은 상한(창마다 `minGapMs` 에 최대 1번)을 지키면서, 간격 안에 신호가 오면 간격이 끝날 때 1번 더 읽는다
 *   (끝 1번만 — 신호가 여러 개여도 합친다). 그래서 호출 상한은 main 과 같고 놓치는 신호는 없다.
 * - 설계: docs/audit/admin-dashboard-refresh-entry-design-2026-11-29.md 결정 4 보완 (재감사 2차 새 결함 1).
 */
export const ADMIN_BELL_REALTIME_MIN_GAP_MS = 5_000;

export type AdminBellRealtimeThrottle = {
  /** 실시간 신호 1번 */
  trigger: () => void;
  /** 예약된 끝 읽기 취소 (화면 정리) */
  dispose: () => void;
};

export function createAdminBellRealtimeThrottle(input: {
  run: () => void;
  minGapMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}): AdminBellRealtimeThrottle {
  const gap = input.minGapMs ?? ADMIN_BELL_REALTIME_MIN_GAP_MS;
  const now = input.now ?? (() => Date.now());
  const setTimer = input.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = input.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  let lastRunAt = Number.NEGATIVE_INFINITY;
  let trailing: unknown = null;

  const fire = () => {
    lastRunAt = now();
    input.run();
  };

  return {
    trigger() {
      const since = now() - lastRunAt;
      if (since >= gap) {
        fire();
        return;
      }
      if (trailing != null) return; // 끝 읽기가 이미 예약됨 — 합친다
      trailing = setTimer(() => {
        trailing = null;
        fire();
      }, gap - since);
    },
    dispose() {
      if (trailing != null) clearTimer(trailing);
      trailing = null;
    },
  };
}
