"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { peekAppBootProfile } from "@/lib/app-boot/app-boot-store";
import { getBoundAuthUserId } from "@/lib/auth/client-instance-id";
import { hasLoginCookieInDocument } from "@/lib/auth/login-cookie-hint";
import { readHubPublicConfig } from "@/lib/hub/hub-public-config.client";
import {
  DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE,
  normalizeDeliveryLaunchContent,
  normalizeDeliveryLaunchMode,
  normalizeFreeUntil,
  type DeliveryLaunchPublicState,
} from "@/lib/delivery/launch/delivery-launch-contract";

/**
 * 배달 오픈 상태 (클라이언트) — `/api/stores/launch-state` 1회 합침 + 짧은 메모리 캐시.
 * 첫 페인트: 이 기기에 마지막으로 받은 상태(localStorage)를 먼저 쓰고 네트워크 값으로 맞춘다.
 * 한 번도 받은 적 없으면 `null`(= 아직 모름) — 화면은 배너 자리만 잡고 목록은 막지 않는다.
 *
 * 감사 C (Owner 「결함 수정 진행」 2026-11-10):
 * - 기기 저장값에는 보는 사람 판정(`viewerBypass`)을 넣지 않는다 — 계정을 바꿔도 이전 계정 판정이 쓰이지 않게.
 * - 경로 막기·매장 진입 막기는 `{ confirmedOnly: true }` = 이번 실행에서 서버가 준 값만 쓴다.
 *   기기 저장값(이전 상태)으로 정식 운영 중에 화면을 막지 않는다. 서버 조회 실패면 정식 운영(막지 않음).
 *
 * 남은 위험 설계 판 2 §2-C·§7-3-12 (Owner 승인 2026-12-05) — 확인용 계정이 늘 「모집 → 정식」으로 바뀌던 결함:
 * - 기기에는 보는 사람 판정을 `viewer: { uid, viewerBypass }` 두 값으로만 둔다. 위 감사 C 의 목적(다른 계정 판정 금지)은 지킨다 —
 *   지금 로그인 계정(첫 그림 때 동기로 읽히는 부팅 프로필 → 마지막 로그인 계정 바인딩, 로그인 쿠키가 있을 때만)과 같을 때만 쓰고,
 *   다르거나 모르면 false 다. 로그아웃·계정 전환 wipe 가 이 저장값을 지운다(기기 유지 키 아님).
 * - 이 값은 첫 그림 모양에만 쓴다. 경로·매장 진입 막기는 지금처럼 `confirmedOnly`(이번 실행의 서버 값)만 정한다.
 * - 저장값이 없으면(그 기기 첫 방문) 공개 설정 묶음(`useHubPublicConfig` 의 `deliveryLaunchMode`)으로 자리 모양(모집/정식)을 고른다.
 */

const TTL_MS = 20_000;
const LS_KEY = "dibay:delivery-launch-state:v1";

/** 이번 실행에서 서버가 준 값만 담는다(기기 저장값은 넣지 않음) */
let memo: { state: DeliveryLaunchPublicState; expiresAt: number } | null = null;
const listeners = new Set<(s: DeliveryLaunchPublicState) => void>();

/** 지금 로그인 계정 — 로그인 쿠키가 있을 때만 부팅 프로필(같은 실행) → 마지막 로그인 계정 바인딩(문서 열기) */
export function peekLaunchViewerUid(): string | null {
  if (typeof document === "undefined") return null;
  if (!hasLoginCookieInDocument(document.cookie)) return null;
  const id = peekAppBootProfile()?.id?.trim() || getBoundAuthUserId();
  return id || null;
}

function parseState(raw: unknown): DeliveryLaunchPublicState | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  return {
    mode: normalizeDeliveryLaunchMode(o.mode),
    freeUntil: normalizeFreeUntil(o.freeUntil),
    freePromoActive: o.freePromoActive === true,
    fabEnabled: o.fabEnabled !== false,
    content: normalizeDeliveryLaunchContent(o.content),
    viewerBypass: o.viewerBypass === true,
  };
}

/** 기기 저장값 — 보는 사람 판정은 저장한 계정과 지금 계정이 같을 때만 살린다 */
function readLastKnown(): DeliveryLaunchPublicState | null {
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Record<string, unknown> | null;
    const parsed = parseState(o);
    if (!parsed) return null;
    const viewer = o?.viewer as { uid?: unknown; viewerBypass?: unknown } | null | undefined;
    const uid = typeof viewer?.uid === "string" ? viewer.uid : "";
    const sameViewer = uid.length > 0 && uid === peekLaunchViewerUid();
    return { ...parsed, viewerBypass: sameViewer && viewer?.viewerBypass === true };
  } catch {
    return null;
  }
}

function writeLastKnown(s: DeliveryLaunchPublicState): void {
  try {
    const uid = peekLaunchViewerUid();
    /** 저장 형식: 공용 상태 + `viewer` 두 값만(계정을 모르면 viewer 없음) */
    const stored = uid ?
        { ...s, viewerBypass: false, viewer: { uid, viewerBypass: s.viewerBypass === true } }
      : { ...s, viewerBypass: false };
    window.localStorage.setItem(LS_KEY, JSON.stringify(stored));
  } catch {
    /* 저장 불가 기기 — 무시 */
  }
}

/** 저장값이 없을 때 — 공개 설정 묶음의 모집/정식으로 자리 모양만(문구는 기본값, 보는 사람 판정 없음) */
function readHubConfigPlaceholderState(): DeliveryLaunchPublicState | null {
  const mode = readHubPublicConfig()?.deliveryLaunchMode ?? null;
  if (!mode) return null;
  return { ...DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE, mode, viewerBypass: false };
}

export function peekDeliveryLaunchState(opts?: { confirmedOnly?: boolean }): DeliveryLaunchPublicState | null {
  if (memo && memo.expiresAt > Date.now()) return memo.state;
  if (opts?.confirmedOnly || typeof window === "undefined") return null;
  return readLastKnown() ?? readHubConfigPlaceholderState();
}

/** 서버 값 — 조회 실패 시 막는 쪽은 정식 운영(막지 않음), 화면 표시 쪽은 마지막 값 */
function fallbackState(confirmedOnly: boolean): DeliveryLaunchPublicState {
  if (confirmedOnly) return memo?.state ?? DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE;
  return memo?.state ?? readLastKnown() ?? DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE;
}

export function fetchDeliveryLaunchState(opts?: {
  force?: boolean;
  confirmedOnly?: boolean;
}): Promise<DeliveryLaunchPublicState> {
  if (!opts?.force && memo && memo.expiresAt > Date.now()) return Promise.resolve(memo.state);
  const confirmedOnly = opts?.confirmedOnly === true;
  return runSingleFlight("delivery:launch-state", async (): Promise<DeliveryLaunchPublicState | null> => {
    try {
      const res = await fetch("/api/stores/launch-state", { cache: "no-store" });
      const data = (await res.json()) as { ok?: boolean; state?: unknown };
      const parsed = data?.ok ? parseState(data.state) : null;
      if (!parsed) return null;
      memo = { state: parsed, expiresAt: Date.now() + TTL_MS };
      writeLastKnown(parsed);
      listeners.forEach((fn) => fn(parsed));
      return parsed;
    } catch {
      return null;
    }
  }).then((s) => s ?? fallbackState(confirmedOnly));
}

/**
 * `null` = 아직 모름(첫 방문 기기에서 첫 응답 전) 또는 `enabled=false`.
 * `enabled=false` 면 네트워크를 쓰지 않는다 (배달 밖 화면에서 불필요한 조회 방지).
 */
export function useDeliveryLaunchState(
  enabled = true,
  opts?: { confirmedOnly?: boolean }
): DeliveryLaunchPublicState | null {
  const [state, setState] = useState<DeliveryLaunchPublicState | null>(null);
  const confirmedOnly = opts?.confirmedOnly === true;
  /**
   * 마지막으로 받은 상태는 **그리기 전에** 넣는다(layout effect). 예전 `useEffect` 는 첫 화면이 상태 없이 한 번 그려져
   * DIPICK 매장 모집 배너 자리가 비었다가 다음 틀에 나타났다 — 「뼈대 → 빈 화면 → 배너」 깜박임
   * (실기 12-04 22:39 PHT · 설계 `docs/audit/app-resume-hub-flicker-design-2026-12-04.md` 2-1 · Owner 「승인, 구현」).
   */
  useLayoutEffect(() => {
    if (!enabled) return;
    const peek = peekDeliveryLaunchState({ confirmedOnly });
    if (peek) setState(peek);
  }, [enabled, confirmedOnly]);
  useEffect(() => {
    if (!enabled) {
      setState(null);
      return;
    }
    let alive = true;
    const onChange = (s: DeliveryLaunchPublicState) => {
      if (alive) setState(s);
    };
    listeners.add(onChange);
    void fetchDeliveryLaunchState({ confirmedOnly }).then((s) => {
      if (alive) setState(s);
    });
    return () => {
      alive = false;
      listeners.delete(onChange);
    };
  }, [enabled, confirmedOnly]);
  return state;
}

/** 이 사람 화면에 매장 모집(배너·흐림·FAB·경로 막기)을 적용하는가 — 어드민이 지정한 확인용 계정은 false */
export function isDeliveryRecruiting(state: DeliveryLaunchPublicState | null): boolean {
  return state?.mode === "recruiting" && state.viewerBypass !== true;
}

/** 매장 모집 중인데 보는 사람이 어드민이 지정한 확인용 계정 — 화면은 정식 운영처럼, 주문만 막는다 */
export function isDeliveryRecruitingReviewer(state: DeliveryLaunchPublicState | null): boolean {
  return state?.mode === "recruiting" && state.viewerBypass === true;
}
