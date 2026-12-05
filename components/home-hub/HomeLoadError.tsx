"use client";

import { LoadFailureState } from "@/components/net/LoadFailureState";

/**
 * 홈 섹션 로드 실패 — 섹션마다 같은 단일 실패 화면(좁은 칸 여백)
 * (설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §5-4 · 예전 회색 한 줄 + 테두리 버튼 대체).
 * 연결 복귀 자동 다시 읽기는 섹션 쪽 `useRetryOnReconnect` 가 그대로 한다.
 */
export function HomeLoadError({ onRetry }: { onRetry: () => unknown }) {
  return <LoadFailureState onRetry={onRetry} compact testId="home-load-failure" />;
}
