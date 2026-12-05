/**
 * 연결 복귀 신호 — 단일 정의 (설계 `docs/audit/resume-network-recovery-audit-2026-12-03.md` §5-2 D1 · Owner 「PR A 구현」 2026-12-03).
 *
 * 「연결이 돌아왔다」를 알리는 문서 이벤트 1개. 받는 곳은 복귀 조정자(`lib/app-resume/app-resume-coordinator.client.ts`)뿐이고,
 * 화면은 조정자에 `triggers: ["reconnect"]` 작업으로 등록해 받는다(전역 `online` 직접 구독을 늘리지 않음 — 진입·복귀 하드락 H5-1 방향).
 *
 * 보내는 곳:
 * - `lib/net/network-health.client.ts` — 안내 띠 상태가 문제 → 정상으로 바뀔 때(`health_ok`), 기기 `online` 뒤
 *   DIBAY 확인 요청이 성공했을 때(`online_verified`). `online` 이벤트만으로는 보내지 않는다(실제 인터넷 전에 옴).
 * - 네이티브(D9)는 이 이벤트를 직접 보내지 않는다 — `dibay:native-network-available` 을 보내고 `network-health` 가
 *   DIBAY 확인 요청으로 확인한 뒤 이 이벤트(`online_verified`·`health_ok`)를 낸다.
 */
export const CONNECTIVITY_RESTORED_EVENT = "dibay:connectivity-restored";

export type ConnectivityRestoredDetail = { source: string };

/**
 * 연결 복귀 신호 순번 — 신호를 받을 작업이 잠깐 없던 화면이 다시 실패했을 때 놓친 신호를 알아보는 데만 쓴다.
 * 시각(ms)이 아니라 순번 — 같은 1ms 안의 다시 읽기 시작·신호 앞뒤를 놓치지 않게.
 */
let connectivityRestoredSeq = 0;

export function getConnectivityRestoredSeq(): number {
  return connectivityRestoredSeq;
}

/** 시험 전용 — 앞 시험의 신호 순번이 다음 시험에 남지 않게 */
export function __resetConnectivityRestoredForTest(): void {
  connectivityRestoredSeq = 0;
}

export function dispatchConnectivityRestored(source: string): void {
  connectivityRestoredSeq += 1;
  try {
    if (typeof window === "undefined" || typeof CustomEvent !== "function") return;
    window.dispatchEvent(new CustomEvent<ConnectivityRestoredDetail>(CONNECTIVITY_RESTORED_EVENT, { detail: { source } }));
  } catch {
    /* 신호 실패는 화면 동작에 영향 없음 */
  }
}
