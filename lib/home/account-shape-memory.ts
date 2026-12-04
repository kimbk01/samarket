import { useSyncExternalStore } from "react";
import { RESTORE_ACCOUNT_GUEST, readLifecycleAccountKey } from "@/lib/lifecycle/restore-envelope";

/**
 * 허브 첫 화면 모양 기억 — 계정별 (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` §4-4 H5 · §4-5 M1 · §9-3-12).
 * HOME·MY 첫 화면 자리 부품이 「이 기기에서 이 계정이 마지막으로 본 모양」(칸 구성·칸 수·높이)을 첫 그림부터 그린다.
 *
 * - 계정 = 로그인 쿠키의 사용자 id(`readLifecycleAccountKey`). 쿠키가 없으면 「guest」 — 로그아웃하면 자동으로 손님 모양을 읽는다.
 *   다른 계정의 값은 읽지 않는다(계정 전환 = 그 계정의 값 또는 기본 모양).
 * - 표시용 모양 값일 뿐 권한이 아니다. 개인 정보·금액은 넣지 않는다(칸 켜짐·칸 수·px 만).
 * - 서버·하이드레이션 첫 그림 = null(기본 모양) → 하이드레이션 뒤 기기 값. 하단 탭 뼈대처럼 클라이언트에서 처음 그리는 곳은 첫 그림부터 기기 값.
 * - 남는 위험: 어드민이 칸 구성을 바꾼 직후 1회는 예전 모양으로 그렸다가 바뀐다(§9-3-12).
 */

const ACCOUNTS_MAX = 4;

type StoredEntry = { at: number; shape: unknown };
type StoredMap = Record<string, StoredEntry>;

export type AccountShapeMemory<T> = {
  /** 지금 계정의 기억 모양 (브라우저 전용 · 없거나 모양이 틀리면 null) */
  read: () => T | null;
  /** 지금 계정의 모양을 남긴다 — 같으면 쓰지 않는다 */
  write: (shape: T) => void;
  /** 서버·하이드레이션 = null → 그 뒤 기기 값 */
  useShape: () => T | null;
};

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function currentAccount(): string {
  try {
    return readLifecycleAccountKey() || RESTORE_ACCOUNT_GUEST;
  } catch {
    return RESTORE_ACCOUNT_GUEST;
  }
}

function parseMap(raw: string | null): StoredMap {
  if (!raw) return {};
  try {
    const o = JSON.parse(raw) as unknown;
    return o && typeof o === "object" && !Array.isArray(o) ? (o as StoredMap) : {};
  } catch {
    return {};
  }
}

/** 지금 계정이 손님(로그인 쿠키 없음)인가 — 브라우저 전용, 서버는 null */
export function readAccountIsGuest(): boolean | null {
  if (typeof window === "undefined") return null;
  return currentAccount() === RESTORE_ACCOUNT_GUEST;
}

export function createAccountShapeMemory<T>(storageKey: string, parse: (v: unknown) => T | null): AccountShapeMemory<T> {
  let cache: { raw: string | null; account: string; value: T | null } | null = null;
  const listeners = new Set<() => void>();

  const read = (): T | null => {
    const s = storage();
    if (!s) return null;
    let raw: string | null = null;
    try {
      raw = s.getItem(storageKey);
    } catch {
      raw = null;
    }
    const account = currentAccount();
    if (cache && cache.raw === raw && cache.account === account) return cache.value;
    const entry = parseMap(raw)[account];
    let value: T | null = null;
    try {
      value = entry && typeof entry === "object" ? parse(entry.shape) : null;
    } catch {
      value = null;
    }
    cache = { raw, account, value };
    return value;
  };

  const write = (shape: T): void => {
    const s = storage();
    if (!s) return;
    const account = currentAccount();
    let map: StoredMap;
    try {
      map = parseMap(s.getItem(storageKey));
    } catch {
      return;
    }
    if (map[account] && JSON.stringify(map[account]!.shape) === JSON.stringify(shape)) return;
    map[account] = { at: Date.now(), shape };
    const keep = Object.entries(map)
      .sort((a, b) => (b[1]?.at ?? 0) - (a[1]?.at ?? 0))
      .slice(0, ACCOUNTS_MAX);
    try {
      s.setItem(storageKey, JSON.stringify(Object.fromEntries(keep)));
    } catch {
      return;
    }
    for (const l of listeners) l();
  };

  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    return () => {
      listeners.delete(cb);
    };
  };

  const getServerSnapshot = () => null;
  const useShape = (): T | null => useSyncExternalStore(subscribe, read, getServerSnapshot);

  return { read, write, useShape };
}

/** 정수 px · 개수 검사 — 범위 밖이면 undefined */
export function intInRange(v: unknown, min: number, max: number): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : undefined;
}

const noopSubscribe = () => () => {};
const serverNull = () => null;

/** 로그인 쿠키 유무 — 서버·하이드레이션 = null, 그 뒤 브라우저 값(첫 클라이언트 그림부터) */
export function useAccountIsGuestHint(): boolean | null {
  return useSyncExternalStore(noopSubscribe, readAccountIsGuest, serverNull);
}
