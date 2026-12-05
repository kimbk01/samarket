"use client";

import { LoadFailureState } from "@/components/net/LoadFailureState";

/**
 * 거래 목록 로드 실패 — 빈 목록과 구분 (홈·카테고리 공용).
 * 2026-12-05: 단일 실패 화면 `LoadFailureState` 로 통일 (설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §5-4).
 * 보이던 목록이 있으면 이 화면을 쓰지 않는다 — `HomeProductList` `failListKeepingVisible`(내용 그대로 + 상태 띠).
 */
export function TradeListErrorState({
  onRetry,
  autoRetryOnReconnect = true,
}: {
  onRetry: () => unknown;
  /** 화면이 같은 다시 읽기를 `useRetryOnReconnect` 로 이미 등록했으면 false (마켓 목록) */
  autoRetryOnReconnect?: boolean;
}) {
  return <LoadFailureState onRetry={onRetry} testId="trade-list-load-failure" autoRetryOnReconnect={autoRetryOnReconnect} />;
}
