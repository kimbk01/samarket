import { useSyncExternalStore } from "react";
import { readShapeMemoryCondition } from "@/lib/ui/shape-memory-condition";

/**
 * DIPICK(`/stores`) 첫 화면 모양 기억 — 이 기기가 마지막으로 그린 업종판 높이·상단 배너 수.
 * 하단 탭 뼈대와 화면 자체 대기가 이 값으로 **실제 첫 화면과 같은 크기**를 잡는다
 * (설계 `docs/audit/app-resume-hub-flicker-design-2026-12-04.md` 판 2 · 2-1 · 재감사: 196px 고정 판 자리·배너 0개 기기의 배너 자리).
 * 기기별 편의값 — 없거나 읽기 실패면 기본 모양(업종판 기본 규격·배너 자리 있음)으로 그린다.
 *
 * 업종판 높이는 폭·언어·글자 배율에 따라 달라진다 → 조건 키(`readShapeMemoryCondition()`: 폭 구간 + 언어 + 글자 배율)별로 둔다.
 * 다른 조건(태블릿 회전·600~767 기기·ko↔en·글자 크기 변경)에서 잰 높이는 쓰지 않는다
 * (남은 위험 설계 판 2 §2-E-4·§7-2-7 · Owner 승인 2026-12-05). 값 = px 만.
 */

/** 재감사 R3 (광고 감사 B-4 마무리) 에서 쓰던 키 그대로 — 저장된 값을 이어 쓴다 */
const HERO_COUNT_STORAGE_KEY = "samarket:stores-home-hero-count:v1";
/** v2 = 조건 키 → px (v1 은 조건 없는 정수라 읽지 않는다) */
const BOARD_HEIGHT_STORAGE_KEY = "dibay:stores-home-board-height:v2";
const BOARD_HEIGHT_MIN = 80;
const BOARD_HEIGHT_MAX = 720;
/** 조건 키 최대 수(회전·언어 전환 정도) — 넘으면 오래된 것부터 버린다 */
const BOARD_CONDITIONS_MAX = 6;
const CONDITION_KEY_MAX_LEN = 40;

function boardHeightOk(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= BOARD_HEIGHT_MIN && n <= BOARD_HEIGHT_MAX;
}

function readBoardHeightMap(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(BOARD_HEIGHT_STORAGE_KEY);
    const o = raw ? (JSON.parse(raw) as unknown) : null;
    if (!o || typeof o !== "object" || Array.isArray(o)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(o as Record<string, unknown>).slice(-BOARD_CONDITIONS_MAX)) {
      if (k && k.length <= CONDITION_KEY_MAX_LEN && boardHeightOk(v)) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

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

/** 지금 조건(폭 구간·언어·글자 배율)에서 잰 업종판 높이 — 같은 조건 값이 없으면 null(기본 모양) */
export function readStoredStoresHomeBoardHeight(): number | null {
  const condition = readShapeMemoryCondition();
  if (!condition) return null;
  return readBoardHeightMap()[condition] ?? null;
}

/** 업종판이 실제로 그려진 높이(px, 정수)를 지금 조건 키로 남긴다 — 같으면 쓰지 않는다 */
export function writeStoredStoresHomeBoardHeight(px: number): void {
  const n = Math.round(px);
  if (!boardHeightOk(n)) return;
  const condition = readShapeMemoryCondition();
  if (!condition) return;
  const prev = readBoardHeightMap();
  if (prev[condition] === n) return;
  const rest = Object.entries(prev).filter(([k]) => k !== condition);
  const next = Object.fromEntries([...rest, [condition, n]].slice(-BOARD_CONDITIONS_MAX));
  try {
    window.localStorage.setItem(BOARD_HEIGHT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* 저장 못 하면 다음에도 기본 모양 */
  }
}

const noopSubscribe = () => () => {};

/** 서버·하이드레이션 첫 그림 = null(기본 모양) → 하이드레이션 뒤 기기 값 */
export function useStoredStoresHomeBoardHeight(): number | null {
  return useSyncExternalStore(noopSubscribe, readStoredStoresHomeBoardHeight, () => null);
}

export function useStoredHeroBannerCount(): number | null {
  return useSyncExternalStore(noopSubscribe, readStoredHeroBannerCount, () => null);
}
