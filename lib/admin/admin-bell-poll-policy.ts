import { NOTIFICATION_SYNC_POLL_MS } from "@/lib/notifications/notification-events";

/**
 * 관리자 종(`/api/admin/admin-bell`) 주기 조회 규칙 (2026-11-29 · Owner 「넣어라」 — 대시보드 자동 갱신 쉼과 같은 문제).
 * 운영 실측(11-29 11:00~13:30 PHT): 켜 둔 관리자 창의 종 조회가 Supabase 665번 — 75초마다 + 창이 다시 보일 때마다 시간 제한 없이.
 *
 * - 보통: 75초마다(예전 그대로).
 * - 입력(마우스·키보드·터치) 없이 10분 → 5분마다 1번으로 늦춘다. **멈추지 않는다** — 켜 둔 창은 새 충전·문의 알림 소리를
 *   듣는 용도이기도 해서, 실시간 신호가 끊겨도 5분 안에는 숫자·소리가 따라온다. 실시간 신호로 하는 조회는 그대로다.
 * - 창이 다시 보일 때·쉬다가 입력이 올 때: 마지막 조회에서 75초가 지났을 때만 바로 1번(예전: 보일 때마다).
 */
/** 보통 주기 = 알림 동기화 주기(75초)와 같은 값 */
export const ADMIN_BELL_POLL_MS = NOTIFICATION_SYNC_POLL_MS;
export const ADMIN_BELL_IDLE_AFTER_MS = 10 * 60_000;
export const ADMIN_BELL_IDLE_POLL_MS = 5 * 60_000;
/** 타이머 오차 — 차례 판정이 조금 일찍 불려도 이번 차례로 본다 */
const JITTER_MS = 2_000;
/**
 * 차례를 판정하는 시계 간격(네트워크 요청 없음). 75초 타이머로 판정하면 실시간 조회가 사이에 끼었을 때
 * 다음 주기 조회가 약 148초까지 밀린다(독립 감사 2026-11-29) → 15초마다 판정해 「마지막 조회 + 주기」를 최대 15초 안에 지킨다.
 */
export const ADMIN_BELL_POLL_CHECK_MS = 15_000;

export function adminBellIsIdle(now: number, lastInputAt: number): boolean {
  return now - lastInputAt >= ADMIN_BELL_IDLE_AFTER_MS;
}

/** 지금 주기 조회를 할 차례인가 (마지막 조회 = 이유와 상관없이 마지막으로 종을 읽은 시각) */
export function adminBellPollDue(input: { now: number; lastRefreshAt: number; lastInputAt: number }): boolean {
  const gap = adminBellIsIdle(input.now, input.lastInputAt) ? ADMIN_BELL_IDLE_POLL_MS : ADMIN_BELL_POLL_MS;
  return input.now - input.lastRefreshAt >= gap - JITTER_MS;
}
