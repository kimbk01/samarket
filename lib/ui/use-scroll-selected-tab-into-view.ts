"use client";

import { useEffect, useRef, type RefObject } from "react";

const SELECTED_TAB_SELECTOR = '[aria-selected="true"], .dibay-secondary-tab--active, .sam-tab--active';

/**
 * 가로 스크롤 탭 줄 — 선택 탭이 화면 밖이면 가운데로 스크롤 (크롬 S3 2026-11-02 · 감사 T-08).
 * 선택 탭이 바뀔 때만 움직인다. 첫 표시는 즉시, 이후는 부드럽게(동작 줄이기 설정이면 즉시).
 * 넘치지 않는 줄(균등 분할)은 건드리지 않는다.
 *
 * 재는 시점 = 다음 그리기 프레임(requestAnimationFrame) — 화면을 붙이는 작업 도중 `scrollWidth`·`getBoundingClientRect` 를
 * 읽으면 방금 붙은 화면 전체의 스타일·배치를 강제로 즉시 계산해(그 뒤 화면이 바뀌면 한 번 더) 화면 이동이 0.03~0.08초 더 멈췄다
 * (실측 2026-12-03 22:45 PHT, `docs/audit/lounge-entry-full-audit-2026-12-03.md` §5 P2). 프레임 시작에서 재면 그 프레임이 어차피 할
 * 배치 1번으로 끝나고, 그리기 전에 맞추므로 보이는 동작은 같다.
 */
export function useScrollSelectedTabIntoView(
  trackRef: RefObject<HTMLElement | null>,
  /** false = 화면이 자체 스크롤 로직을 가진 경우(커뮤니티 주제 줄) — 이중 스크롤 방지 */
  enabled = true
): void {
  const lastSelectedRef = useRef<Element | null>(null);
  const rafRef = useRef<number | null>(null);
  /** 첫 표시 예약이 아직 재지 못한 채 새 선택으로 바뀌어도 첫 표시(즉시)로 맞춘다 */
  const firstPendingRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    const track = trackRef.current;
    if (!track) return;
    const selected = track.querySelector<HTMLElement>(SELECTED_TAB_SELECTOR);
    if (!selected || selected === lastSelectedRef.current) return;
    const first = lastSelectedRef.current == null || (rafRef.current != null && firstPendingRef.current);
    lastSelectedRef.current = selected;
    firstPendingRef.current = first;
    if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") return;
    /** 이전 예약이 남아 있으면 새 선택으로 바꾼다(마지막 선택만 맞춘다) */
    if (rafRef.current != null) window.cancelAnimationFrame(rafRef.current);
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      firstPendingRef.current = false;
      if (!track.isConnected || !selected.isConnected) return;
      if (track.scrollWidth <= track.clientWidth + 1) return;
      const trackRect = track.getBoundingClientRect();
      const tabRect = selected.getBoundingClientRect();
      const target = track.scrollLeft + (tabRect.left - trackRect.left) - (trackRect.width - tabRect.width) / 2;
      const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      track.scrollTo({ left: Math.max(0, target), behavior: first || reduceMotion ? "auto" : "smooth" });
    });
  });

  /**
   * 사라질 때만 예약 취소 — 다시 그려질 때마다 취소하면 선택이 그대로인 다음 렌더에서 예약이 없어진다.
   * 재지 못하고 취소됐으면(보관 화면 숨김·StrictMode) 선택 기억을 지워 다시 보일 때 맞춘다(재감사).
   */
  useEffect(
    () => () => {
      if (rafRef.current != null) {
        if (typeof window !== "undefined") window.cancelAnimationFrame(rafRef.current);
        lastSelectedRef.current = null;
      }
      rafRef.current = null;
    },
    []
  );
}
