/**
 * 서버 본문 보존 판정 — 구글 렌더 증거 설계 F2 (`docs/marketing/seo-render-chunk-guard-design-2026-12-03.md`).
 *
 * 증거: 구글 실제 URL 테스트가 그린 DOM(2026-12-03 22:18 PHT)에 시작 가드 오류 덮개가 서버 본문을 덮었고, 로컬에서
 * JS 조각 25% 차단 시 홈·라운지·마켓·키워드 화면이 모두 같은 덮개 — 덮개 밑 DOM 에는 본문이 그대로 있었다.
 * 규칙: **웹**(앱 셸 아님) 문서에 서버 본문 표시(`data-dibay-server-content`)가 있으면, 조각 실패·멈춤으로 화면을 덮거나
 * 문서를 새로고침하지 않고 본문을 그대로 둔 채 위쪽 작은 띠만 보인다. 앱(Capacitor)·표시 없는 웹 문서는 지금 그대로.
 * `next` 의존 없음 — 인라인 시작 가드(문자열)와 같은 규칙을 이 파일의 상수로 공유한다.
 */
export const SERVER_CONTENT_ATTR = "data-dibay-server-content" as const;
export const PARTIAL_LOAD_NOTICE_ID = "dibay-partial-load-notice" as const;

type NativeSignalWindow = {
  androidBridge?: unknown;
  DibayBootBridge?: unknown;
  __dibayNativeSplashDismiss?: unknown;
  webkit?: { messageHandlers?: { bridge?: unknown; DibayBootBridge?: unknown } };
  Capacitor?: { getPlatform?: () => string; isNativePlatform?: () => boolean };
};

/**
 * 앱 셸 신호가 하나라도 있으면 앱 — 보수적으로(앱을 웹으로 잘못 보면 OS 시작 화면 탈출 장치가 꺼진다).
 * `isCapacitorNativePlatform` 의 신호 + 네이티브 시작 브리지.
 */
export function hasNativeShellSignal(w: NativeSignalWindow | undefined): boolean {
  if (!w) return false;
  try {
    if (w.androidBridge || w.DibayBootBridge || w.__dibayNativeSplashDismiss) return true;
    if (w.webkit?.messageHandlers?.bridge || w.webkit?.messageHandlers?.DibayBootBridge) return true;
    const p = w.Capacitor?.getPlatform?.();
    if (p === "android" || p === "ios") return true;
    if (w.Capacitor?.isNativePlatform?.() === true) return true;
  } catch {
    return true;
  }
  return false;
}

/** 웹 문서이고 서버 본문 표시가 있는가 */
export function isWebDocumentWithServerContent(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (hasNativeShellSignal(window as unknown as NativeSignalWindow)) return false;
  return document.querySelector(`[${SERVER_CONTENT_ATTR}]`) !== null;
}
