import { useSyncExternalStore } from "react";

/**
 * DIPICK(`/stores`) 첫 화면 모양 기억 — 이 기기가 마지막으로 그린 업종판 높이·상단 배너 수.
 * 하단 탭 뼈대와 화면 자체 대기가 이 값으로 **실제 첫 화면과 같은 크기**를 잡는다
 * (설계 `docs/audit/app-resume-hub-flicker-design-2026-12-04.md` 판 2 · 2-1 · 재감사: 196px 고정 판 자리·배너 0개 기기의 배너 자리).
 * 기기별 편의값 — 없거나 읽기 실패면 기본 모양(업종판 기본 규격·배너 자리 있음)으로 그린다.
 */

/** 재감사 R3 (광고 감사 B-4 마무리) 에서 쓰던 키 그대로 — 저장된 값을 이어 쓴다 */
const HERO_COUNT_STORAGE_KEY = "samarket:stores-home-hero-count:v1";
const BOARD_HEIGHT_STORAGE_KEY = "dibay:stores-home-board-height:v1";
const BOARD_HEIGHT_MIN = 80;
const BOARD_HEIGHT_MAX = 720;

function readInt(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    const n = raw == null ? NaN : Number(raw);
    return Number.isInteger(n) ? n : null;
  } catch {
    return null;
  }
}

function writeInt(key: string, n: number): void {
  try {
    window.localStorage.setItem(key, String(n));
  } catch {
    /* 저장 못 하면 다음에도 기본 모양 */
  }
}

export function readStoredHeroBannerCount(): number | null {
  const n = readInt(HERO_COUNT_STORAGE_KEY);
  return n != null && n >= 0 ? n : null;
}

export function writeStoredHeroBannerCount(n: number): void {
  writeInt(HERO_COUNT_STORAGE_KEY, n);
}

export function readStoredStoresHomeBoardHeight(): number | null {
  const n = readInt(BOARD_HEIGHT_STORAGE_KEY);
  return n != null && n >= BOARD_HEIGHT_MIN && n <= BOARD_HEIGHT_MAX ? n : null;
}

/** 업종판이 실제로 그려진 높이(px, 정수)를 남긴다 — 같으면 쓰지 않는다 */
export function writeStoredStoresHomeBoardHeight(px: number): void {
  const n = Math.round(px);
  if (n < BOARD_HEIGHT_MIN || n > BOARD_HEIGHT_MAX) return;
  if (readStoredStoresHomeBoardHeight() === n) return;
  writeInt(BOARD_HEIGHT_STORAGE_KEY, n);
}

const noopSubscribe = () => () => {};

/** 서버·하이드레이션 첫 그림 = null(기본 모양) → 하이드레이션 뒤 기기 값 */
export function useStoredStoresHomeBoardHeight(): number | null {
  return useSyncExternalStore(noopSubscribe, readStoredStoresHomeBoardHeight, () => null);
}

export function useStoredHeroBannerCount(): number | null {
  return useSyncExternalStore(noopSubscribe, readStoredHeroBannerCount, () => null);
}
