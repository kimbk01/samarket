"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 「다시 시도」 누름 처리 — 단일 정의 (최종 감사 2026-12-06 낮음 9 · 실패 화면·다음 쪽 실패 줄이 같은 코드를 따로 갖던 것을 합침).
 * 누르는 동안 한 번만 · `onRetry` 가 Promise 를 돌려주면 끝날 때까지 `retrying` · 화면이 사라진 뒤에는 상태를 바꾸지 않는다.
 */
export function useRetryPending(onRetry: (() => unknown) | undefined): { retrying: boolean; handleRetry: () => void } {
  const [retrying, setRetrying] = useState(false);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);
  const handleRetry = useCallback(() => {
    if (retrying) return;
    setRetrying(true);
    let result: unknown;
    try {
      result = onRetry?.();
    } catch {
      result = null;
    }
    void Promise.resolve(result)
      .catch(() => undefined)
      .finally(() => {
        if (aliveRef.current) setRetrying(false);
      });
  }, [onRetry, retrying]);
  return { retrying, handleRetry };
}
