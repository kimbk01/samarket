"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";

/**
 * 홈 칸 「다시 시도」가 돌려주는 Promise — 다시 읽기가 끝나면(성공·실패 모두) 풀린다
 * (설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §7 20번: 실패 화면 버튼 스피너가 끝까지 돈다).
 *
 * - `wait()` = 다시 시도 함수가 돌려줄 Promise.
 * - `settle()` = 칸의 읽기 효과가 끝날 때(살아 있는 실행만) 부른다. 화면이 사라질 때도 풀어 스피너가 남지 않는다.
 */
export function useHomeReloadWaiters(): { wait: () => Promise<void>; settle: () => void } {
  const waitersRef = useRef<Array<() => void>>([]);
  const wait = useCallback(() => new Promise<void>((resolve) => waitersRef.current.push(resolve)), []);
  const settle = useCallback(() => {
    const list = waitersRef.current;
    if (list.length === 0) return;
    waitersRef.current = [];
    for (const resolve of list) resolve();
  }, []);
  useEffect(() => settle, [settle]);
  return useMemo(() => ({ wait, settle }), [wait, settle]);
}
