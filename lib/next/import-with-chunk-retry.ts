/**
 * Next/Webpack `dynamic()` 청크 로드 실패 완화.
 *
 * - dev: HMR·재컴파일 후 열린 탭이 **이전 청크 URL** 을 요청 → ChunkLoadError (오버레이에 stale 표시)
 * - prod: 배포 직후 예전 HTML/탭이 삭제된 청크를 요청할 때 동일
 */

import { noteEntryFailure } from "@/lib/telemetry/entry-telemetry.client";
import { CONNECTIVITY_RESTORED_EVENT } from "@/lib/net/connectivity-restored-event";
import { isCallPathForNavigationStall } from "@/lib/net/navigation-stall-policy";
import { readOwnLiveCall } from "@/lib/call/own-live-call";

/**
 * 기기가 「인터넷 없음」을 알리는가 — 브라우저 `navigator.onLine === false` 만 본다.
 * 네이티브 값(`internetValidated`)은 OS 연결 확인 주소를 막는 망에서 「없음」으로 굳을 수 있어 새로고침이 영영 미뤄지므로 쓰지 않는다(독립 재감사 2).
 */
function browserReportsOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function hasOwnLiveCallNow(): boolean {
  try {
    return readOwnLiveCall() != null;
  } catch {
    return true;
  }
}

export const SAMARKET_CHUNK_RELOAD_SESSION_KEY = "samarket:chunk-reload-once";

export function isWebpackChunkLoadError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "ChunkLoadError") return true;
  return /loading chunk|ChunkLoadError|Failed to fetch dynamically imported module/i.test(err.message);
}

export function clearChunkReloadSessionFlag(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(SAMARKET_CHUNK_RELOAD_SESSION_KEY);
  } catch {
    /* noop */
  }
}

/** 세션당 1회 전체 새로고침 — 새 manifest·청크 해시를 받기 위함 */
export function scheduleChunkReloadOnce(): void {
  if (typeof window === "undefined") return;
  try {
    const n = Number(sessionStorage.getItem(SAMARKET_CHUNK_RELOAD_SESSION_KEY) ?? "0");
    if (n >= 1) return;
    sessionStorage.setItem(SAMARKET_CHUNK_RELOAD_SESSION_KEY, "1");
  } catch {
    /* noop */
  }
  // C8 관측 — 새로고침 직전 즉시 송신, 다음 문서가 회복 여부(after_reload)를 남긴다. 새로고침 동작은 그대로.
  noteEntryFailure("chunk_reload");
  window.location.reload();
}

/**
 * 같은 빌드로 새로고침을 이미 했으면 다시 하지 않는 키 (R2-b — app-entry-resume-stabilization-plan §1).
 * `SAMARKET_CHUNK_RELOAD_SESSION_KEY` 는 AppBootProvider 가 마운트마다 지워 「페이지 로드당 1회」가 되어, 마운트 뒤에도
 * 계속 실패하는 청크가 있으면 새로고침이 끝없이 반복될 수 있었다. 이 키는 지우지 않는다 — 같은 빌드로 다시 실패하면
 * 새로고침해도 소용없으므로 오류 화면(「다시 시도」)에 맡긴다. 새 배포(빌드 SHA 변경)면 1회 다시 허용.
 */
export const SAMARKET_CHUNK_RELOAD_BUILD_KEY = "samarket:chunk-reload-build";

function currentWebBuildKey(): string {
  const sha = (process.env.NEXT_PUBLIC_WEB_DEPLOY_SHA ?? "").trim();
  return sha || "dev";
}

/**
 * 비통화 경로 전용 — 루트 오류 화면·최상위 오류 화면·AppBootProvider 전역 미처리 거부.
 * 통화 청크 경계(IncomingCallOverlayChunkBoundary·importWithChunkRetry)는 통화 규정상 `scheduleChunkReloadOnce` 그대로.
 * @returns 새로고침을 시작했으면 true
 */
export function scheduleChunkReloadOncePerBuild(): boolean {
  if (typeof window === "undefined") return false;
  /**
   * 기기가 인터넷 없음이면 지금 새로고침하지 않는다 — 새 문서도 못 받아 안드로이드 「연결 안 됨」 화면만 남았다
   * (실기 2026-12-04 09:50 Xiaomi 104: 비행기 모드에서 라운지 → 조각 실패 → 새로고침 → 네이티브 오류 화면).
   * 빌드당 1회 표시는 쓰지 않고 남겨 두고, 연결 복귀 신호(DIBAY 확인 요청 성공 뒤에만 옴) 때 같은 판정으로 1번 다시 부른다.
   */
  if (browserReportsOffline()) {
    reloadWhenConnectivityRestored();
    return false;
  }
  const build = currentWebBuildKey();
  try {
    if (sessionStorage.getItem(SAMARKET_CHUNK_RELOAD_BUILD_KEY) === build) return false;
    sessionStorage.setItem(SAMARKET_CHUNK_RELOAD_BUILD_KEY, build);
  } catch {
    // 저장소를 못 쓰면 반복을 막을 수 없다 → 새로고침하지 않고 오류 화면에 맡긴다.
    return false;
  }
  noteEntryFailure("chunk_reload");
  window.location.reload();
  return true;
}

let connectivityWaiter: (() => void) | null = null;

/**
 * 연결 복귀 신호 1번에 조각 새로고침 판정을 1번 다시 한다(대기는 문서당 1개).
 * 그때 통화 화면이거나 통화 중이면 새로고침하지 않는다(독립 재감사 1 — 멈춤 처리와 같은 조건).
 */
function reloadWhenConnectivityRestored(): void {
  if (connectivityWaiter) return;
  const onRestored = () => {
    window.removeEventListener(CONNECTIVITY_RESTORED_EVENT, onRestored);
    connectivityWaiter = null;
    if (isCallPathForNavigationStall(window.location.pathname) || hasOwnLiveCallNow()) return;
    scheduleChunkReloadOncePerBuild();
  };
  connectivityWaiter = onRestored;
  window.addEventListener(CONNECTIVITY_RESTORED_EVENT, onRestored);
}

/** 시험 전용 — 대기 해제 */
export function resetChunkReloadConnectivityWaitForTest(): void {
  if (connectivityWaiter && typeof window !== "undefined") {
    window.removeEventListener(CONNECTIVITY_RESTORED_EVENT, connectivityWaiter);
  }
  connectivityWaiter = null;
}

/** 이 빌드에서 아직 조각 새로고침을 하지 않았나(읽기만). 저장소를 못 쓰면 false — 반복을 막을 수 없으므로 하지 않는다. */
export function canScheduleChunkReloadThisBuild(): boolean {
  if (typeof window === "undefined") return false;
  /** 인터넷 없음이면 지금은 새로고침하지 않는다(위 `scheduleChunkReloadOncePerBuild` 와 같은 판정) */
  if (browserReportsOffline()) return false;
  try {
    return sessionStorage.getItem(SAMARKET_CHUNK_RELOAD_BUILD_KEY) !== currentWebBuildKey();
  } catch {
    return false;
  }
}

export function importWithChunkRetry<T>(loader: () => Promise<T>, retriesLeft = 1): Promise<T> {
  return loader().catch((err: unknown) => {
    if (!isWebpackChunkLoadError(err)) throw err;
    if (retriesLeft > 0) {
      return importWithChunkRetry(loader, retriesLeft - 1);
    }
    scheduleChunkReloadOnce();
    return new Promise<T>(() => {
      /* reload 진행 중 — 무한 pending */
    });
  });
}
