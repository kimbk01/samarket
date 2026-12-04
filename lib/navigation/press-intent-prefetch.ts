"use client";

import { useCallback, useEffect, useRef, type PointerEvent } from "react";

/**
 * 목록 카드 → 상세 미리받기 = **누르는 카드 1장만** (Supabase 요청 급증 2026-12-04 · `docs/audit/supabase-request-surge-2026-12-04.md`).
 *
 * 예전: 카드 `<Link prefetch>`(화면에 보이기만 해도 상세를 서버에서 통째로 그림) + 손 댐(`pointerdown`)마다 상세 전체 미리받기.
 * → 앱을 열 때마다 첫 화면 카드 약 8장 × 상세 1번(서버 조회 10여 건)이 누르지 않아도 나가고,
 *   목록을 스크롤하려고 손가락을 댄 카드마다 또 나갔다(운영 12-03 `/post/[id]` 서버 실행 5,906번 · 실제 상세 문서 요청 57번).
 *
 * 지금: 마우스·펜은 누르는 순간, 손가락은 **움직이지 않고 {@link PRESS_INTENT_TOUCH_DELAY_MS} 동안 누르고 있을 때만** 미리받기.
 * 스크롤(손가락 이동·브라우저가 가져감 `pointercancel`)·손 뗌·카드 밖으로 나감이면 취소 — 짧은 탭은 누름 이동이 그대로 1번 받는다.
 */
export const PRESS_INTENT_TOUCH_DELAY_MS = 90;
export const PRESS_INTENT_MOVE_PX = 10;

export type PressIntentPrefetchHandlers = {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onPointerLeave: () => void;
};

export function usePressIntentPrefetch(run: () => void, enabled: boolean): PressIntentPrefetchHandlers {
  const timerRef = useRef<number | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  }, [run]);

  const cancel = useCallback(() => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startRef.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      cancel();
      if (!enabled) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (e.pointerType !== "touch") {
        runRef.current();
        return;
      }
      startRef.current = { x: e.clientX, y: e.clientY };
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        startRef.current = null;
        runRef.current();
      }, PRESS_INTENT_TOUCH_DELAY_MS);
    },
    [cancel, enabled]
  );

  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const start = startRef.current;
      if (!start) return;
      if (Math.abs(e.clientX - start.x) > PRESS_INTENT_MOVE_PX || Math.abs(e.clientY - start.y) > PRESS_INTENT_MOVE_PX) {
        cancel();
      }
    },
    [cancel]
  );

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
  };
}
