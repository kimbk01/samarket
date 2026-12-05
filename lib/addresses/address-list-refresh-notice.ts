import type { NetworkNoticeProblem } from "@/lib/net/use-network-notice-problem";

/**
 * 주소 목록이 보이는데 다시 받기가 실패했을 때 한 줄 안내(+다시 시도)를 보일지 (CTA-004 · 네트워크 오류 안내 단일 정의).
 * - 목록이 없으면 이 안내가 아니라 공통 실패 화면(`MyStateView` error)이 맡는다.
 * - 연결 문제면 하단 상태 띠가 알리므로 목록 위에 상자를 끼우지 않는다.
 * - 연결은 정상인데 서버가 실패하면 띠가 없으니 안내를 보인다 — 조용히 묻히지 않게(최종 감사 2026-12-06 재감사).
 */
export function shouldShowAddressListRefreshNotice(input: {
  listLength: number;
  refreshFailed: boolean;
  networkProblem: NetworkNoticeProblem | null;
}): boolean {
  return input.listLength > 0 && input.refreshFailed && input.networkProblem === null;
}
