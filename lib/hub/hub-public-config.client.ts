"use client";

import { useSyncExternalStore } from "react";
import { parseHubPublicConfig, type HubPublicConfig } from "@/lib/hub/hub-public-config-contract";
import { isCallSurfaceTransitionPath } from "@/components/route-transition/call-surface-transition-path";

/**
 * 허브 첫 화면 자리용 공개 설정 — 기기 저장 + 받기 (남은 위험 설계 판 2 §7-1-2).
 *
 * - 자리 부품(하단 탭 뼈대·loading·화면 대기)과 실제 화면이 **같은 값**을 읽는다 → 첫 방문·어드민 변경 뒤에도 칸 구성이 같다.
 * - 받기: 앱이 첫 그림을 그린 뒤 쉬는 시간 1회 + 복귀(포그라운드) 때 — 60초 안에는 다시 받지 않는다.
 *   통화 화면·메신저 방 경로에서는 받지 않는다(통화 경로 시각 불변 · 통화 변경 규정 1번).
 * - 실제 화면이 더 새 값을 받으면 `patchHubPublicConfig` 로 고친다 → 다음 진입 자리가 새 값.
 * - 공개 값만 저장한다(개인 정보·금액 없음). 읽기는 `useSyncExternalStore`(서버 = null).
 */

const STORAGE_KEY = "dibay:hub-public-config:v1";
const REFETCH_MIN_GAP_MS = 60_000;

let cache: { raw: string | null; value: HubPublicConfig | null } | null = null;
const listeners = new Set<() => void>();
let lastFetchAt = 0;
let inflight: Promise<void> | null = null;

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readHubPublicConfig(): HubPublicConfig | null {
  const s = storage();
  if (!s) return null;
  let raw: string | null = null;
  try {
    raw = s.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (cache && cache.raw === raw) return cache.value;
  let value: HubPublicConfig | null = null;
  try {
    value = raw ? parseHubPublicConfig(JSON.parse(raw)) : null;
  } catch {
    value = null;
  }
  cache = { raw, value };
  return value;
}

function write(next: HubPublicConfig): void {
  const s = storage();
  if (!s) return;
  const raw = JSON.stringify(next);
  try {
    if (s.getItem(STORAGE_KEY) === raw) return;
    s.setItem(STORAGE_KEY, raw);
  } catch {
    return;
  }
  for (const l of listeners) l();
}

/** 항목별로 받은 값만 덮는다(null 항목 = 이번에 모름 → 지난 값 유지) */
function merge(prev: HubPublicConfig | null, next: HubPublicConfig): HubPublicConfig {
  if (!prev) return next;
  return {
    at: next.at,
    /**
     * 서버는 홈 구성 읽기 실패를 null(모름)로 준다(`loadHomeLayoutServerCachedStrict`) — 지난 값 유지(재감사 1회차).
     * `source:"default"` 는 저장값이 정말 없을 때만 오므로 덮는다(재감사 2회차: 어드민 구성 삭제 뒤 기본 구성으로 돌아감).
     */
    home: next.home ?? prev.home,
    deliveryLaunchMode: next.deliveryLaunchMode ?? prev.deliveryLaunchMode,
    eventHero: next.eventHero ?? prev.eventHero,
    login: next.login ?? prev.login,
    philifeNeighborStrip: next.philifeNeighborStrip ?? prev.philifeNeighborStrip,
  };
}

/** 실제 화면이 받은 새 값으로 고친다(예: 홈 서버 구성 판이 다르면) — 같으면 쓰지 않는다 */
export function patchHubPublicConfig(patch: Partial<Omit<HubPublicConfig, "at">>): void {
  const prev = readHubPublicConfig();
  const base: HubPublicConfig = prev ?? {
    at: Date.now(),
    home: null,
    deliveryLaunchMode: null,
    eventHero: null,
    login: null,
    philifeNeighborStrip: null,
  };
  const next = { ...base, ...patch } as HubPublicConfig;
  if (JSON.stringify({ ...next, at: 0 }) === JSON.stringify({ ...base, at: 0 })) return;
  write({ ...next, at: Date.now() });
}

export function shouldSkipHubPublicConfigFetch(pathname: string | null | undefined): boolean {
  const p = String(pathname ?? "");
  return isCallSurfaceTransitionPath(p) || /^\/community-messenger\/rooms\/[^/]+/.test(p);
}

/** 받기 — 60초 안·통화/방 경로·진행 중이면 건너뛴다. 실패는 조용히 무시(지난 값 유지) */
export function fetchHubPublicConfig(pathname: string | null | undefined, now = Date.now()): Promise<void> | null {
  if (typeof window === "undefined") return null;
  if (shouldSkipHubPublicConfigFetch(pathname)) return null;
  if (inflight) return inflight;
  if (now - lastFetchAt < REFETCH_MIN_GAP_MS) return null;
  lastFetchAt = now;
  inflight = (async () => {
    try {
      const res = await fetch("/api/public/hub-config", { credentials: "omit" });
      if (!res.ok) return;
      const json = (await res.json().catch(() => null)) as { ok?: boolean; config?: unknown } | null;
      const next = json?.ok ? parseHubPublicConfig(json.config) : null;
      if (next) write(merge(readHubPublicConfig(), next));
    } catch {
      /* 오프라인 등 — 지난 값 유지 */
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

/** 서버·hydration = null → 그 뒤 기기 값 */
export function useHubPublicConfig(): HubPublicConfig | null {
  return useSyncExternalStore(subscribe, readHubPublicConfig, () => null);
}

/** 시험 전용 */
export function __resetHubPublicConfigForTest(): void {
  cache = null;
  listeners.clear();
  lastFetchAt = 0;
  inflight = null;
}
