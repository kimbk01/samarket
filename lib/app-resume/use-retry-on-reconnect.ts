"use client";

import { useEffect, useRef } from "react";
import { registerAppResumeTask } from "@/lib/app-resume/app-resume-coordinator.client";

/**
 * 실패 화면 자동 다시 읽기 (설계 `docs/audit/resume-network-recovery-audit-2026-12-03.md` §5-2 D3 · Owner 「PR A 구현」).
 *
 * 화면이 **오류 상태일 때만**(`active`) 복귀 조정자에 작업을 등록해, 연결이 돌아오거나(`reconnect`) 앱이 다시 보이면(`resume`)
 * 그 화면의 기존 「다시 시도」 함수를 1회 부른다. 성공해 오류가 풀리거나 화면이 사라지면 해제한다.
 * - 신호마다 1회 · 같은 작업이 실행 중이면 겹쳐 부르지 않음(조정자) → 반복·폴링 없음.
 * - 문서 새로고침 금지 — `retry` 는 제자리 다시 읽기여야 한다.
 * - 성공한 화면은 등록하지 않으므로 평상시 요청 0.
 */
export function useRetryOnReconnect(id: string, active: boolean, retry: () => unknown): void {
  const retryRef = useRef(retry);
  useEffect(() => {
    retryRef.current = retry;
  }, [retry]);

  useEffect(() => {
    if (!active) return;
    return registerAppResumeTask({
      id: `retry-on-reconnect:${id}`,
      lane: "auth",
      auth: "none",
      triggers: ["resume", "reconnect"],
      run: async () => {
        await retryRef.current();
      },
    });
  }, [id, active]);
}
