"use client";

import { useCallback, useEffect, useRef } from "react";

/**
 * 실시간 변경 → 화면 다시 받기 공통 규칙 (재감사 v2 §5-4).
 * - `delayMs` 안에 온 신호는 1번으로 묶는다(첫 신호 뒤 `delayMs` 에 실행, 미루기 아님).
 * - 실행 시점에 화면이 숨겨져 있으면 받지 않고 「건너뜀」만 기억한다. 다시 보이면 정확히 1번 받는다.
 * - 화면을 떠나면 대기 중 타이머·보임 이벤트를 정리한다.
 * 같은 규칙을 쓰는 화면: 메신저 방 상세. (통화 목록 `AdminChatCallsPage` 는 같은 규칙을 파일 안에 두고 있다 —
 * 통화 경로 파일이라 import 교체는 통화 변경 규정 절차에서 한다.)
 */
export function createHiddenAwareRefreshTrigger(opts: {
  delayMs: number;
  run: () => void;
  isHidden: () => boolean;
}): { trigger: () => void; onVisible: () => void; dispose: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let skippedWhileHidden = false;
  let disposed = false;
  return {
    trigger() {
      if (disposed || timer) return;
      timer = setTimeout(() => {
        timer = null;
        if (disposed) return;
        if (opts.isHidden()) {
          skippedWhileHidden = true;
          return;
        }
        opts.run();
      }, opts.delayMs);
    },
    onVisible() {
      if (disposed || opts.isHidden() || !skippedWhileHidden) return;
      skippedWhileHidden = false;
      opts.run();
    },
    dispose() {
      disposed = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

/** 위 규칙의 React 훅 — 돌려주는 함수는 화면이 살아 있는 동안 같은 참조다(구독 콜백에 그대로 넘긴다). */
export function useHiddenAwareRefreshTrigger(run: () => void, delayMs: number): () => void {
  const runRef = useRef(run);
  const ctlRef = useRef<ReturnType<typeof createHiddenAwareRefreshTrigger> | null>(null);

  useEffect(() => {
    runRef.current = run;
  }, [run]);

  useEffect(() => {
    const ctl = createHiddenAwareRefreshTrigger({
      delayMs,
      run: () => runRef.current(),
      isHidden: () => document.visibilityState === "hidden",
    });
    ctlRef.current = ctl;
    const onVisibility = () => ctl.onVisible();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      ctl.dispose();
      if (ctlRef.current === ctl) ctlRef.current = null;
    };
  }, [delayMs]);

  return useCallback(() => {
    ctlRef.current?.trigger();
  }, []);
}
