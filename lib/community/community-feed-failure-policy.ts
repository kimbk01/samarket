/**
 * 라운지 정보공유 피드 — 불러오기 실패 처리 규칙 (순수 함수 · 시험 대상).
 * 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §2 결함 1·3 · §5-1 (Owner 「승인, 구현 진행」 2026-12-05).
 *
 * - 다음 쪽 실패: 무한 스크롤만 멈춘다(관찰이 실패 요청을 되풀이하지 않게). 원인과 상관없이(서버 오류 포함) 연결 복귀·앱 복귀 때 다시 켠다 —
 *   서버 오류는 띠가 뜨지 않으므로 멈춘 채 남지 않게(재감사 2026-12-05).
 * - 이 질의의 글이 화면에 있으면: 상자 없이 내용 그대로(결함 1) · 무한 스크롤 유지(결함 3). 네트워크 실패면 복귀 때 첫 쪽 1회.
 * - 글이 없으면: 단일 실패 화면(`LoadFailureState`) + 무한 스크롤 끔. 네트워크 실패면 복귀 때 첫 쪽 1회.
 */
export type CommunityFeedFailureDecision = {
  /** 단일 실패 화면을 그린다 */
  showFailureScreen: boolean;
  /** 무한 스크롤(`hasMore`)을 끈다 */
  stopLoadMore: boolean;
  /** 연결 복귀·앱 복귀 때 첫 쪽 다시 읽기 등록 */
  retryFirstPageOnReconnect: boolean;
  /** 연결 복귀·앱 복귀 때 무한 스크롤 다시 켜기 등록(다음 쪽 실패면 항상) */
  resumeLoadMoreOnReconnect: boolean;
};

export function decideCommunityFeedFailure(input: {
  append: boolean;
  rowsVisible: boolean;
  network: boolean;
}): CommunityFeedFailureDecision {
  if (input.append) {
    return {
      showFailureScreen: false,
      stopLoadMore: true,
      retryFirstPageOnReconnect: false,
      resumeLoadMoreOnReconnect: true,
    };
  }
  if (input.rowsVisible) {
    return {
      showFailureScreen: false,
      stopLoadMore: false,
      retryFirstPageOnReconnect: input.network,
      resumeLoadMoreOnReconnect: false,
    };
  }
  return {
    showFailureScreen: true,
    stopLoadMore: true,
    retryFirstPageOnReconnect: input.network,
    resumeLoadMoreOnReconnect: false,
  };
}
