"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getNetworkHealthServerState,
  getNetworkHealthState,
  subscribeNetworkHealth,
  type NetworkHealthState,
} from "@/lib/net/network-health.client";

/**
 * 연결 문제 상태 — 화면 쪽 단일 정의 (최종 감사 2026-12-06 낮음 9 · 안내 띠·실패 화면·홈 환율 칸이 따로 갖던 감지 3벌을 합침).
 * 판정(`network-health`) + 기기 끊김 신호(`navigator.onLine`). 판정이 정상이어도 기기가 끊김이면 끊김(예전 띠와 같은 기준).
 * 통화 화면 띠(`WebConnectivityBanner`)는 통화 변경 규정에 따라 쓰지 않는다.
 */
export type NetworkNoticeProblem = Exclude<NetworkHealthState, "ok">;

export function resolveNetworkNoticeProblem(health: NetworkHealthState, browserOnline: boolean): NetworkNoticeProblem | null {
  if (health !== "ok") return health;
  return browserOnline ? null : "device_offline";
}

function useBrowserOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    if (typeof navigator === "undefined") return;
    setOnline(navigator.onLine !== false);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

/** 지금 보여야 할 연결 문제 — 없으면 null */
export function useNetworkNoticeProblem(): NetworkNoticeProblem | null {
  const health = useSyncExternalStore(subscribeNetworkHealth, getNetworkHealthState, getNetworkHealthServerState);
  return resolveNetworkNoticeProblem(health, useBrowserOnline());
}

/**
 * 내용 없이 실패한 칸을 접을지 — 하단 띠가 연결 문제를 보일 때 접고, 연결이 정상인데 실패(서버 500 등)면 접지 않는다
 * (띠가 없으니 칸 자리에 실패 화면 · 최종 감사 2026-12-06 낮음 5).
 * 한 번 연결 문제로 접힌 실패는 그 실패가 풀릴 때(다시 읽기 시작)까지 접힌 채 둔다 — 연결이 돌아온 순간
 * 실패 화면이 잠깐 끼었다가 다시 읽기로 빠지며 칸이 두 번 움직이지 않게(재감사 낮음). 단 연결이 돌아오고 5초 안에
 * 다시 읽기가 시작되지 않으면 접힘을 풀어 칸 실패 화면(「다시 시도」)을 보인다.
 * 그동안의 다시 읽기는 연결 복귀 신호를 받는 쪽(칸 훅·화면 등록)이 맡는다.
 */
export function useFailureCollapsed(failed: boolean): boolean {
  const problem = useNetworkNoticeProblem();
  const [prevFailed, setPrevFailed] = useState(failed);
  const [collapsedOnce, setCollapsedOnce] = useState(failed && problem !== null);
  if (failed !== prevFailed) {
    setPrevFailed(failed);
    setCollapsedOnce(failed && problem !== null);
  } else if (failed && problem !== null && !collapsedOnce) {
    setCollapsedOnce(true);
  }
  // 연결이 돌아왔는데 다시 읽기가 시작되지 않은 채(신호 권한을 이미 썼거나·숨김 중 복귀) 남으면 접힘을 풀어 칸 실패 화면을 보인다 —
  // 안내 없이 칸이 계속 비어 있지 않게(재감사 낮음 1). 복귀 조정자가 다시 읽기를 시작하는 데 걸리는 시간(관문 1.5초 + 여유)보다 길게.
  const waitingRelease = failed && problem === null && collapsedOnce;
  useEffect(() => {
    if (!waitingRelease) return;
    const timer = setTimeout(() => setCollapsedOnce(false), FAILURE_COLLAPSE_RELEASE_MS);
    return () => clearTimeout(timer);
  }, [waitingRelease]);
  return failed && (problem !== null || collapsedOnce);
}

/** 연결 복귀 뒤 접힌 실패를 풀기까지 — 앱 복귀·연결 복귀 겹침 창(`RETRY_ON_RECONNECT_OVERLAP_MS`)과 같은 5초 */
export const FAILURE_COLLAPSE_RELEASE_MS = 5_000;
