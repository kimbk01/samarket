/**
 * 관리자 탭 사이 조회 결과 나눠 주기 — 재감사 v2 §5-1(종 새로 읽기)·§5-3(운영 콘솔 대기열).
 *
 * 받은 알림 요약 중계(`admin-inbox-summary-client`)와 같은 방식: 한 탭이 읽은 결과를 같은 브라우저의 다른 관리자 탭에
 * BroadcastChannel 로 넘기고, 받은 탭은 자기 조회를 하지 않는다. 받은 탭은 다시 넘기지 않는다(되돌이 없음).
 * 결과에는 조회를 시작한 시각(같은 브라우저 시계)을 붙여, 더 늦게 시작한 조회 결과만 반영한다.
 * BroadcastChannel 이 없으면 아무것도 하지 않는다(각 탭이 지금처럼 따로 읽음).
 */

export type AdminCrossTabResult<T> = { v: 1; key: string; payload: T; startedAt: number };

export type AdminCrossTabResultShare<T> = {
  post: (key: string, payload: T, startedAt: number) => void;
  listen: (onResult: (msg: AdminCrossTabResult<T>) => void) => () => void;
  close: () => void;
};

export function openAdminCrossTabResultShare<T>(
  channelName: string,
  create: (name: string) => BroadcastChannel | null = (name) => {
    try {
      return typeof BroadcastChannel === "function" ? new BroadcastChannel(name) : null;
    } catch {
      return null;
    }
  }
): AdminCrossTabResultShare<T> {
  const bc = create(channelName);
  return {
    post(key, payload, startedAt) {
      if (!bc) return;
      try {
        bc.postMessage({ v: 1, key, payload, startedAt } satisfies AdminCrossTabResult<T>);
      } catch {
        /* 복제할 수 없는 값 — 나눠 주기만 건너뛴다 */
      }
    },
    listen(onResult) {
      if (!bc) return () => {};
      const handler = (ev: MessageEvent) => {
        const d = ev.data as Partial<AdminCrossTabResult<T>> | null;
        if (!d || d.v !== 1 || typeof d.key !== "string" || typeof d.startedAt !== "number") return;
        onResult({ v: 1, key: d.key, payload: d.payload as T, startedAt: d.startedAt });
      };
      bc.addEventListener("message", handler);
      return () => bc.removeEventListener("message", handler);
    },
    close() {
      try {
        bc?.close();
      } catch {
        /* ignore */
      }
    },
  };
}

/**
 * 주기 조회 차례인가 — 다른 탭이 나눠 준 결과(또는 이 탭 조회)가 주기 안에 이미 있으면 건너뛴다.
 * 여유(slackMs)만큼 일찍 온 결과도 「이번 차례 몫」으로 본다(탭마다 타이머가 조금씩 어긋나서).
 */
export function adminSharedPollDue(input: { now: number; lastResultAt: number; intervalMs: number; slackMs?: number }): boolean {
  const slack = input.slackMs ?? 1_000;
  return input.now - input.lastResultAt >= input.intervalMs - slack;
}

/** 종 결과 채널 이름 (Provider 전용) */
export const ADMIN_BELL_RESULT_CHANNEL = "samarket:admin-bell-result";
/** 운영 콘솔 대기열 결과 채널 이름 */
export const ADMIN_OPS_QUEUE_RESULT_CHANNEL = "samarket:admin-ops-console-queue";
