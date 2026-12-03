"use client";

/**
 * 관리자 화면 폭 3단 — 단일 정의 (설계 `docs/audit/admin-owner-viewport-gate-audit-2026-11-28.md` §4-1).
 *
 * - C 좁음  : 폭 < 600   — 휴대폰 세로, Slide Over. ☰ 전체 메뉴 · 카드 줄 · 전체 화면 상세/입력.
 * - M 중간  : 600 ~ 1023 — 태블릿 세로, 분할 화면, PC 반쪽 창. ☰ 덮개 메뉴(글자 전체 · 2026-12-03 접힌 막대 폐지) · 우선 열 표 · 드로어.
 * - E 넓음  : ≥ 1024     — 태블릿 가로, 노트북·모니터, 세로로 긴 PC 창. 지금 PC 화면 그대로.
 *
 * 판단은 **현재 창 폭만** 쓴다. 기기 종류·화면 방향(`orientation`)으로 정하지 않는다
 * (Android window size class 지침 · 정적 검사 `scripts/check-admin-responsive-contract.mjs` G1).
 * CSS 는 같은 경계를 `app/samarket-components.css` 의 `@media (max-width: 599.98px)` · `(max-width: 1023.98px)` 로 쓰고,
 * Tailwind 는 `max-[600px]`(폭 < 600)·`min-[1024px]`(폭 ≥ 1024)를 쓴다 — 소수점 폭에서도 셋이 같은 단을 고른다.
 */

import { useSyncExternalStore } from "react";

export type AdminWindowClass = "C" | "M" | "E";

/** M 시작 폭 (Android compact 상한과 같음, 프로젝트 태블릿 메뉴 기준 `sideRailMinWidthCss` 와 같음) */
export const ADMIN_WINDOW_M_MIN_PX = 600;
/** E 시작 폭 (설계 v4 §2-4 관리자 최소 규격 1024×768) */
export const ADMIN_WINDOW_E_MIN_PX = 1024;

export const ADMIN_WINDOW_C_MEDIA = `(max-width: ${ADMIN_WINDOW_M_MIN_PX - 0.02}px)`;
export const ADMIN_WINDOW_BELOW_E_MEDIA = `(max-width: ${ADMIN_WINDOW_E_MIN_PX - 0.02}px)`;

export function adminWindowClassForWidth(widthCss: number): AdminWindowClass {
  if (!Number.isFinite(widthCss) || widthCss <= 0) return "E";
  if (widthCss < ADMIN_WINDOW_M_MIN_PX) return "C";
  if (widthCss < ADMIN_WINDOW_E_MIN_PX) return "M";
  return "E";
}

/**
 * 판정은 CSS 와 같은 미디어 조건(matchMedia) — innerWidth 는 정수로 반올림돼 소수점 폭(화면 배율)에서 CSS 와 어긋날 수 있다.
 * 경계 숫자는 시험된 `adminWindowClassForWidth` 와 같다.
 */
function readClientWindowClass(): AdminWindowClass {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "E";
  if (window.matchMedia(ADMIN_WINDOW_C_MEDIA).matches) return "C";
  if (window.matchMedia(ADMIN_WINDOW_BELOW_E_MEDIA).matches) return "M";
  return "E";
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const c = window.matchMedia(ADMIN_WINDOW_C_MEDIA);
  const m = window.matchMedia(ADMIN_WINDOW_BELOW_E_MEDIA);
  c.addEventListener("change", onChange);
  m.addEventListener("change", onChange);
  return () => {
    c.removeEventListener("change", onChange);
    m.removeEventListener("change", onChange);
  };
}

/**
 * 현재 관리자 화면 단. 서버 렌더는 E(지금 PC 화면) — 좁은 화면의 배치 전환은 CSS 미디어가 먼저 맡고,
 * 이 값은 구조 분기(카드 줄·전체 화면 상세)에만 쓴다.
 */
export function useAdminWindowClass(): AdminWindowClass {
  return useSyncExternalStore(subscribe, readClientWindowClass, () => "E");
}
