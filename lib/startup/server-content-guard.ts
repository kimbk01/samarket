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
/** 안내 띠 모양 — 인라인 시작 가드와 클라이언트 띠가 같은 값을 쓴다(한쪽만 바뀌지 않게) */
export const PARTIAL_LOAD_NOTICE_STYLE =
  "position:fixed;top:0;left:0;right:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;gap:12px;min-height:40px;max-height:48px;padding:6px 12px;background:#FFF7E6;color:#362415;font:13px/1.3 system-ui,-apple-system,sans-serif;box-shadow:0 1px 2px rgba(0,0,0,.08)";
export const PARTIAL_LOAD_NOTICE_BUTTON_STYLE =
  "border:none;border-radius:4px;background:#0B421A;color:#FFFCFC;padding:4px 12px;font-size:13px;cursor:pointer";

/** 띠 언어 — 같은 파일의 기존 오류 안내와 같은 규칙(문서 언어가 en 이면 en, 아니면 ko) */
export function partialLoadNoticeLang(htmlLang: string | null | undefined): "ko" | "en" {
  return htmlLang === "en" ? "en" : "ko";
}

/**
 * 사용자가 화면을 한 번이라도 누르거나 키를 쳤는가 — 그 뒤의 조각 실패·멈춤은 앱 안 이동 중일 수 있으므로
 * 기존 자동 새로고침 회복을 쓴다(재감사 2: 회원이 웹에서 이동하다 깨진 채로 남지 않게). 구글 렌더러는 누르지 않는다.
 */
let userInteracted = false;
/** 모듈을 불러올 때 1회 — 시험·특수 환경에서 window 가 일반 객체일 수 있어 함수 여부를 본다(실패해도 판정만 보수적으로) */
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  try {
    const mark = () => {
      userInteracted = true;
    };
    for (const type of ["pointerdown", "keydown", "touchstart"]) {
      window.addEventListener(type, mark, { capture: true, passive: true, once: true });
    }
  } catch {
    /* 등록 실패 — 누름 판정 없이 진행 */
  }
}

/** 시험 전용 */
export function __resetUserInteractedForTest(v = false): void {
  userInteracted = v;
}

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

/** 웹 문서이고, 서버 본문 표시가 있고, 아직 사용자가 누르지 않았는가(첫 문서를 그대로 보는 중) */
export function isWebDocumentWithServerContent(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (userInteracted) return false;
  if (hasNativeShellSignal(window as unknown as NativeSignalWindow)) return false;
  return document.querySelector(`[${SERVER_CONTENT_ATTR}]`) !== null;
}
