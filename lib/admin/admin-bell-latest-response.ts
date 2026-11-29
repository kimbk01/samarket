/**
 * 관리자 종 — 늦게 도착한 옛 응답 버리기 (창 하나 기준).
 * 요청을 시작할 때 `begin()` 으로 번호를 받고, 응답이 오면 `accept(번호)` 가 true 일 때만 화면에 반영한다.
 * 나중에 시작한 요청의 결과가 이미 반영됐으면 그보다 먼저 시작한 요청의 응답은 버린다.
 * (예전 「처리 0.8초 뒤 한 번 더 읽기」가 막으려던 것 — 그 읽기는 5초 응답 캐시에 막혀 동작하지 않았다.)
 */
export type AdminBellLatestResponseGate = {
  begin: () => number;
  accept: (seq: number) => boolean;
  /** 지금까지 반영한 마지막 번호 — 오류(응답 없음)를 표시하기 전에, 그 사이 더 새 응답이 반영됐는지 본다 */
  appliedSeq: () => number;
};

export function createAdminBellLatestResponseGate(): AdminBellLatestResponseGate {
  let started = 0;
  let applied = 0;
  return {
    begin: () => ++started,
    accept: (seq) => {
      if (seq < applied) return false;
      applied = seq;
      return true;
    },
    appliedSeq: () => applied,
  };
}
