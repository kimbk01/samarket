"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

function subscribeViewportResize(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
}

/** `grid-template-columns` 계산값의 열 수 (예: "170px 170px" → 2). 읽지 못하면 null */
export function readGridColumnCount(gridTemplateColumns: string | null | undefined): number | null {
  const v = String(gridTemplateColumns ?? "").trim();
  if (!v || v === "none") return null;
  const n = v.split(/\s+/).filter(Boolean).length;
  return n > 0 ? n : null;
}

/**
 * F3: 거래 격자의 실제 열 수(모바일 2 · 태블릿 3 · 와이드 4). 서버·첫 그림은 `fallback` — hydration 차이 없음.
 * 목록 `<ul>` 이 로딩·빈 화면 뒤에 나중에 생겨도 붙도록 그릴 때마다 대상 요소를 확인한다.
 */
export function useGridColumnCount(
  ref: RefObject<HTMLElement | null>,
  fallback: number,
  /**
   * 배치를 읽지 않고 화면 폭으로 정하는 첫 값(예: `tradeFeedGridColumnsForViewport`) — 서버·hydration 첫 그림은 `fallback`,
   * 그 뒤(앱 안 이동 첫 그림 포함)는 이 값. 실제 열 수는 ResizeObserver 로 확인해 다르면 그 값을 쓴다.
   */
  viewportColumns?: () => number
): number {
  const viewportCount = useSyncExternalStore(
    subscribeViewportResize,
    () => (viewportColumns ? viewportColumns() : fallback),
    () => fallback
  );
  const [measured, setMeasured] = useState<number | null>(null);
  /** 화면 폭으로 정한 값과 실제 값이 같으면 상태를 바꾸지 않는다 — 폰에서 첫 확인 뒤 목록 전체를 한 번 더 그리지 않게(재감사) */
  const viewportCountRef = useRef(viewportCount);
  viewportCountRef.current = viewportCount;
  const observedRef = useRef<HTMLElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (el === observedRef.current) return;
    cleanupRef.current?.();
    cleanupRef.current = null;
    observedRef.current = el;
    if (!el || typeof window === "undefined") return;
    const measure = () => {
      const n = readGridColumnCount(window.getComputedStyle(el).gridTemplateColumns);
      if (n) setMeasured((prev) => ((prev ?? viewportCountRef.current) === n ? prev : n));
    };
    /**
     * 처음 재기도 ResizeObserver 첫 알림에서(그 프레임의 배치가 끝난 뒤) — 예전에는 화면을 붙이는 작업 안에서 바로
     * `getComputedStyle(gridTemplateColumns)` 를 읽어 스타일을 강제로 즉시 계산했다(실측 2026-12-03 23:49 PHT 50ms, 감사 §6 P4).
     * ResizeObserver 가 없는 환경만 다음 프레임에서 잰다.
     */
    if (typeof ResizeObserver === "undefined") {
      const raf = window.requestAnimationFrame(measure);
      cleanupRef.current = () => window.cancelAnimationFrame(raf);
      return;
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    cleanupRef.current = () => ro.disconnect();
  });

  useEffect(
    () => () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      observedRef.current = null;
    },
    []
  );

  return measured ?? viewportCount;
}
