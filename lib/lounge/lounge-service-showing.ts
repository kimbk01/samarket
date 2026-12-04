"use client";

import { useEffect, useSyncExternalStore } from "react";

/**
 * LOUNGE 2차 메뉴(정보 공유 · 마켓 · 모임) 누른 프레임 표시 — 전체 감사 L9
 * (`docs/audit/hub-entry-full-audit-2026-12-05.md` §9-3-9 · Owner 2026-12-05 「메뉴 부분은 상단 기준으로 하는 구현」).
 *
 * - 승인된 「메뉴 순서 방향 연출」(`goLoungeService` → `setMainShellPushAxisIntent`)은 그대로 둔다 — 하단 탭 컨트롤러를 거치지 않는다.
 * - 더해서: 누른 프레임부터 경로가 확정될 때까지, 목표 메뉴가 보관돼 있지 않으면 그 메뉴의 첫 화면 자리 부품을 보인다
 *   (예전: 경로 확정 전까지 이전 메뉴 화면이 그대로 남았다).
 * - 이 모듈은 「지금 누른 목표」만 알린다. 그리는 곳은 허브 보관대(`HubRetentionStack`) — 하단 탭 목표가 있으면 그쪽이 먼저다.
 *
 * 안전장치(남은 값이 다른 화면을 가리지 않게):
 * - 누른 때의 경로(`fromPath`)에 아직 있을 때만 유효하다 — 경로가 바뀌면(목표 도착·다른 이동) 그 즉시 무효.
 * - 8초가 지나도 경로가 그대로면(이동 실패) 지우고 이전 화면을 다시 보인다.
 */
export type LoungeServiceShowingTarget = {
  id: number;
  /** 목표 경로(검색 제외) */
  path: string;
  /** 목표 검색값(`?` 제외, 없으면 "") */
  search: string;
  /** 목표 주소(경로 + 검색) */
  href: string;
  /** 누른 때의 경로 */
  fromPath: string;
  at: number;
};

export const LOUNGE_SERVICE_SHOWING_MAX_MS = 8000;

let current: LoungeServiceShowingTarget | null = null;
let nextId = 1;
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function normalizePath(pathname: string | null | undefined): string {
  const p = ((pathname ?? "").split("?")[0] ?? "").trim().replace(/\/+$/, "");
  return p || "/";
}

function emit(): void {
  for (const l of listeners) l();
}

function clearTimer(): void {
  if (expiryTimer != null) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
}

/** `goLoungeService` 가 `router.replace` 직전에 부른다 */
export function beginLoungeServiceShowing(input: { href: string; fromPath: string | null | undefined }): void {
  const raw = (input.href ?? "").trim();
  const q = raw.indexOf("?");
  const path = normalizePath(q >= 0 ? raw.slice(0, q) : raw);
  const search = q >= 0 ? raw.slice(q + 1) : "";
  const fromPath = normalizePath(input.fromPath);
  if (path === fromPath) return;
  clearTimer();
  current = { id: nextId++, path, search, href: search ? `${path}?${search}` : path, fromPath, at: Date.now() };
  expiryTimer = setTimeout(() => {
    expiryTimer = null;
    current = null;
    emit();
  }, LOUNGE_SERVICE_SHOWING_MAX_MS);
  emit();
}

export function clearLoungeServiceShowing(): void {
  if (!current) return;
  clearTimer();
  current = null;
  emit();
}

export function peekLoungeServiceShowing(): LoungeServiceShowingTarget | null {
  return current;
}

/** 지금 경로 기준 유효한 목표(순수 판정) — 누른 때 경로에 아직 있을 때만 */
export function resolveLoungeServiceShowingForPath(
  target: LoungeServiceShowingTarget | null,
  pathname: string | null | undefined,
  now: number = Date.now()
): LoungeServiceShowingTarget | null {
  if (!target) return null;
  if (now - target.at > LOUNGE_SERVICE_SHOWING_MAX_MS) return null;
  return normalizePath(pathname) === target.fromPath ? target : null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * 허브 보관대가 쓰는 값 — 누른 때 경로에 아직 있으면 목표, 아니면 null.
 * 경로가 바뀌면(도착·다른 이동) 기록을 지운다.
 */
export function useLoungeServiceShowingTarget(pathname: string | null | undefined): LoungeServiceShowingTarget | null {
  const target = useSyncExternalStore(subscribe, peekLoungeServiceShowing, () => null);
  const valid = resolveLoungeServiceShowingForPath(target, pathname);
  const stale = target != null && valid == null;
  useEffect(() => {
    if (stale && peekLoungeServiceShowing() === target) clearLoungeServiceShowing();
  }, [stale, target]);
  return valid;
}

export function __resetLoungeServiceShowingForTest(): void {
  clearTimer();
  current = null;
  nextId = 1;
  listeners.clear();
}
