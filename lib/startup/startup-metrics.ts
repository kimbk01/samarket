"use client";

/**
 * Startup end-to-end timing — `window.__dibayBootMetrics`.
 * Native Android may inject nativeStart/webviewReady/firstHtml via evaluateJavascript.
 *
 * Splash hide contract (Local First Startup):
 * shellReady is only the ConditionalAppShell-mounted metric. Native First Entry dismisses on
 * initialDestinationVisualReady, after the initial route has a nonblank browser presentation.
 * Local Boot Shell may dismiss native splash earlier via DibayBootBridge after shellPaint.
 * P3 (2026-11-12): server-rendered-body routes (home) dismiss earlier — the frame after FCP of the
 * server body, before hydration (`releaseNativeSplashAtServerBodyFrame`, same web dismiss signal, no timer).
 * Approach A (2026-11-18): Android cover launches (`__DIBAY_NATIVE_SPLASH_COVER__ === "1"`, build 72+) skip P3 and
 * dismiss on initialDestinationVisualReady, so the first visible frame is the hydrated screen; the native side hides
 * the cover only after the visual-state (commit) callback. Builds without the cover (≤71 · iOS) keep P3.
 * Auth/admin/account shell-less routes: firstPaint auth_shell_fallback.
 * Root error boundary: error_boundary.
 * DO NOT: homeVisible-as-feed-gate · splash_safety_timeout · delay hide · minimum display duration.
 */

import {
  getLaunchOsReleaseOwner,
  noteDestinationShellFrame,
  noteLaunchOsReleased,
} from "@/lib/launch-intro/os-release-owner";
import { noteEntryReleased } from "@/lib/telemetry/entry-telemetry.client";
import { getLaunchDestination } from "@/lib/launch-intro/startup-destination";
import { isServerBodySplashReleasePath } from "@/lib/layout/server-rendered-body-paths";
import {
  isLaunchPushHoldActive,
  mayReleaseLaunchSplashAt,
  onLaunchPushHandled,
} from "@/lib/startup/launch-push-hold";
import {
  isLaunchDestinationPaintPending,
  stopWatchingLaunchDestinationPaint,
  watchLaunchDestinationPaint,
} from "@/lib/startup/launch-destination-paint";
import { isNativeSplashCoverActive } from "@/lib/startup/native-splash-cover";
import {
  isLifecycleNavDestinationPaintHoldActive,
  mayReleaseForLifecycleNav,
  onLifecycleNavHoldSettled,
} from "@/lib/startup/lifecycle-nav-hold";

export type DibayBootMetrics = {
  nativeStart: number | null;
  webviewReady: number | null;
  firstHtml: number | null;
  shellPaint: number | null;
  handoffStart: number | null;
  firstPaint: number | null;
  reactMounted: number | null;
  /** @deprecated alias kept for metrics readers — same as shellReady */
  homeVisible: number | null;
  shellReady: number | null;
  initialDestinationVisualReady: number | null;
  apiDone: number | null;
  thumbnailVisible: number | null;
  thumbnailRequested: number | null;
  thumbnailLoaded: number | null;
  thumbnailDecoded: number | null;
  /** Last splash dismiss signal reason (shellReady | auth_shell_fallback | native_fallback). */
  splashDismissReason: string | null;
  /** P3: 서버 본문 첫 프레임에서 네이티브 시작 화면을 해제한 시각(hydration 전). 없으면 null. */
  serverBodySplashRelease: number | null;
};

declare global {
  interface Window {
    __dibayBootMetrics?: DibayBootMetrics;
    __dibayStartupMetrics?: Partial<DibayBootMetrics>;
    __dibayNativeSplashDismiss?: () => void;
  }
}

/**
 * Main shell 없는 경로 — shellReady 미발화 시 firstPaint 에서 splash 해제.
 * `app/` 최상위 경로 중 `(main)` 밖의 페이지 세그먼트는 모두 여기 있어야 한다 (해제 주체 0 경로 금지 —
 * `lib/startup/__tests__/splash-release-owner-coverage.test.ts`). `/dev` 는 2026-11-08 C2 에서 추가.
 */
export const SPLASH_AUTH_SHELL_FALLBACK_PREFIXES = [
  "/login",
  "/signup",
  "/auth",
  "/account",
  "/admin",
  "/terms",
  "/privacy",
  "/dev",
] as const;

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function normalizeBootPathname(pathname: string): string {
  const trimmed = pathname.trim();
  if (!trimmed) return "/";
  const qIdx = trimmed.indexOf("?");
  const base = qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed;
  return base.replace(/\/+$/, "") || "/";
}

function readBootPathname(): string {
  if (typeof window === "undefined") return "/";
  return normalizeBootPathname(window.location.pathname ?? "/");
}

export function isSplashAuthShellFallbackPath(pathname: string): boolean {
  const p = normalizeBootPathname(pathname);
  for (const prefix of SPLASH_AUTH_SHELL_FALLBACK_PREFIXES) {
    if (p === prefix || p.startsWith(`${prefix}/`)) return true;
  }
  return false;
}

function emptyMetrics(): DibayBootMetrics {
  return {
    nativeStart: null,
    webviewReady: null,
    firstHtml: null,
    shellPaint: null,
    handoffStart: null,
    firstPaint: null,
    reactMounted: null,
    homeVisible: null,
    shellReady: null,
    initialDestinationVisualReady: null,
    apiDone: null,
    thumbnailVisible: null,
    thumbnailRequested: null,
    thumbnailLoaded: null,
    thumbnailDecoded: null,
    splashDismissReason: null,
    serverBodySplashRelease: null,
  };
}

function ensureMetrics(): DibayBootMetrics {
  if (typeof window === "undefined") {
    return emptyMetrics();
  }
  if (!window.__dibayBootMetrics) {
    window.__dibayBootMetrics = emptyMetrics();
  }
  // Merge any metrics written by Local Boot Shell document.
  try {
    const s = window.__dibayStartupMetrics;
    if (s) {
      if (s.shellPaint != null && window.__dibayBootMetrics.shellPaint == null) {
        window.__dibayBootMetrics.shellPaint = s.shellPaint;
      }
      if (s.handoffStart != null && window.__dibayBootMetrics.handoffStart == null) {
        window.__dibayBootMetrics.handoffStart = s.handoffStart;
      }
    }
  } catch {
    /* ignore */
  }
  return window.__dibayBootMetrics;
}

function setMetric<K extends keyof DibayBootMetrics>(key: K, value: DibayBootMetrics[K]): void {
  const m = ensureMetrics();
  if (m[key] == null) {
    m[key] = value;
  }
}

export function mergeNativeBootMetrics(partial: Partial<DibayBootMetrics>): void {
  const m = ensureMetrics();
  if (partial.nativeStart != null && m.nativeStart == null) m.nativeStart = partial.nativeStart;
  if (partial.webviewReady != null && m.webviewReady == null) m.webviewReady = partial.webviewReady;
  if (partial.firstHtml != null && m.firstHtml == null) m.firstHtml = partial.firstHtml;
  if (partial.shellPaint != null && m.shellPaint == null) m.shellPaint = partial.shellPaint;
  if (partial.handoffStart != null && m.handoffStart == null) m.handoffStart = partial.handoffStart;
  if (partial.firstPaint != null && m.firstPaint == null) m.firstPaint = partial.firstPaint;
  if (partial.reactMounted != null && m.reactMounted == null) m.reactMounted = partial.reactMounted;
  if (partial.shellReady != null && m.shellReady == null) m.shellReady = partial.shellReady;
  if (partial.initialDestinationVisualReady != null && m.initialDestinationVisualReady == null) {
    m.initialDestinationVisualReady = partial.initialDestinationVisualReady;
  }
  if (partial.homeVisible != null && m.homeVisible == null) m.homeVisible = partial.homeVisible;
  if (partial.apiDone != null && m.apiDone == null) m.apiDone = partial.apiDone;
  if (partial.thumbnailVisible != null && m.thumbnailVisible == null) {
    m.thumbnailVisible = partial.thumbnailVisible;
  }
  if (partial.thumbnailRequested != null && m.thumbnailRequested == null) {
    m.thumbnailRequested = partial.thumbnailRequested;
  }
  if (partial.thumbnailLoaded != null && m.thumbnailLoaded == null) {
    m.thumbnailLoaded = partial.thumbnailLoaded;
  }
  if (partial.thumbnailDecoded != null && m.thumbnailDecoded == null) {
    m.thumbnailDecoded = partial.thumbnailDecoded;
  }
  if (partial.splashDismissReason != null && m.splashDismissReason == null) {
    m.splashDismissReason = partial.splashDismissReason;
  }
}

let splashDismissAttempted = false;
/** Web intro + native splash share one app-ready signal (shellReady / auth / error). */
let appReady = false;
const appReadyListeners = new Set<() => void>();

/**
 * Single app-ready signal — (via tryDismissNativeSplash) native splash.
 * Idempotent: repeated calls do not re-notify.
 * Intro product DOM ownership is gone (R15 ABSOLUTE ZERO).
 */
export function markAppReady(reason: string): void {
  if (appReady) return;
  appReady = true;
  for (const listener of appReadyListeners) {
    try {
      listener();
    } catch {
      /* ignore subscriber errors */
    }
  }
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(
        new CustomEvent("dibayAppReady", { detail: { reason } })
      );
    } catch {
      /* ignore */
    }
  }
  if (typeof console !== "undefined" && typeof console.info === "function") {
    console.info(`[dibay-boot] appReady reason=${reason}`);
    console.info(`[dibay-boot] dibayAppReady reason=${reason}`);
  }
}

export function subscribeAppReady(listener: () => void): () => void {
  appReadyListeners.add(listener);
  return () => {
    appReadyListeners.delete(listener);
  };
}

export function getAppReadySnapshot(): boolean {
  return appReady;
}

function logSplashDismiss(reason: string, ok: boolean, detail?: string): void {
  const msg = `[dibay-boot] dismissSplash reason=${reason} ok=${ok}${detail ? ` detail=${detail}` : ""}`;
  if (typeof console !== "undefined" && typeof console.warn === "function") {
    console.warn(msg);
  }
}

/** Splash hide — shellReady 또는 auth shell fallback 에서만 호출. */
export function tryDismissNativeSplash(reason: string): void {
  if (splashDismissAttempted) return;
  splashDismissAttempted = true;
  noteLaunchOsReleased();
  setMetric("splashDismissReason", reason);
  // C8 관측 — 해제 동작에 영향 없음 (예외 삼킴·유휴 시점 송신).
  noteEntryReleased(reason);
  markAppReady(reason);
  // Unblock deferred cold-start network even when auth_shell_fallback skipped markBootMetricsShellReady.
  shellReadyMarked = true;
  flushShellReadyWaiters();

  if (typeof window === "undefined") return;
  dismissNativeSplashBridges(reason);
}

/**
 * 네이티브 시작 화면 해제(브리지 호출)만 — 문서당 1회. P3 의 서버 본문 첫 프레임 해제가 먼저 불렀으면
 * 화면 준비 뒤 `tryDismissNativeSplash` 는 이 부분을 건너뛰고 기록·앱 준비 처리만 한다.
 */
let nativeSplashBridgesDismissed = false;
function dismissNativeSplashBridges(reason: string): void {
  if (nativeSplashBridgesDismissed) return;
  nativeSplashBridgesDismissed = true;

  /**
   * C2 (docs/audit/app-entry-resume-stabilization-plan-2026-11-08.md §4): 네이티브 브리지는 **즉시·동기로** 부른다.
   * 브리지는 네이티브 앱에서만 존재하므로(웹·Windows 셸은 undefined → 무동작) Capacitor 판정 import 가 필요 없다.
   * 이전에는 Capacitor 코어 모듈 동적 불러오기를 기다린 뒤에 불러, 그 청크가 실패하면 해제도 실패했다 (R1-e).
   */
  let bridgeOk = false;
  try {
    const bridge = (
      window as unknown as {
        DibayBootBridge?: {
          dismissSplash?: () => void;
          endHandoffCover?: () => void;
        };
      }
    ).DibayBootBridge;
    if (bridge?.dismissSplash) {
      bridge.dismissSplash();
      bridgeOk = true;
    }
    // Remote App Ready — remove Native Handoff Cover once (idempotent on native side).
    try {
      bridge?.endHandoffCover?.();
    } catch {
      /* ignore */
    }
  } catch (e) {
    logSplashDismiss(reason, false, `DibayBootBridge err=${String(e)}`);
  }

  try {
    window.__dibayNativeSplashDismiss?.();
  } catch {
    /* ignore */
  }

  // R17-OS iOS — release the app-native LaunchScreen continuation
  // (DibayRootBridgeViewController) after the current frame has been presented.
  // Frame fence only: no timer, no network/data wait. Android uses DibayBootBridge above.
  try {
    const wkBootBridge = (
      window as unknown as {
        webkit?: {
          messageHandlers?: {
            DibayBootBridge?: { postMessage: (msg: unknown) => void };
          };
        };
      }
    ).webkit?.messageHandlers?.DibayBootBridge;
    if (wkBootBridge?.postMessage) {
      const postDismiss = () => {
        try {
          wkBootBridge.postMessage({ action: "dismissSplash" });
        } catch {
          /* ignore */
        }
      };
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => requestAnimationFrame(postDismiss));
      } else {
        postDismiss();
      }
    }
  } catch {
    /* ignore */
  }

  // Cap SplashScreen plugin hide — launchShowDuration 0 이라 보조 경로. 실패해도 위 브리지 해제는 이미 끝났다.
  void (async () => {
    try {
      const { Capacitor } = await import("@capacitor/core");
      if (!Capacitor.isNativePlatform()) {
        return;
      }

      try {
        const { SplashScreen } = await import("@capacitor/splash-screen");
        await SplashScreen.hide();
        logSplashDismiss(reason, true, bridgeOk ? "bridge+capacitor" : "capacitor-only");
      } catch (e) {
        logSplashDismiss(reason, bridgeOk, `capacitor err=${String(e)}`);
      }

      if (bridgeOk) {
        logSplashDismiss(reason, true, "bridge");
      } else if (!(window as unknown as { DibayBootBridge?: unknown }).DibayBootBridge) {
        logSplashDismiss(reason, false, "DibayBootBridge missing");
      }
    } catch {
      /* web / capacitor load 실패 — 스플래시 없음 */
    }
  })();
}

/** 서버가 그린 본문이 문서에 있는지 — 본문 자리가 회색 줄(`MainShellDocumentLoading`)이 아니어야 한다 */
export function hasServerRenderedBody(doc: Document): boolean {
  const body = doc.querySelector("[data-main-hub-scroll-body]");
  return Boolean(body) && !doc.querySelector("[data-main-shell-document-loading]");
}

/**
 * P3 (Owner 「P3 진행」 2026-11-12 · docs/audit/ssr-page-body-first-paint-design-2026-11-12.md P3):
 * 서버가 본문까지 그린 화면(허용 목록 = 홈)은 hydration 을 기다리지 않고 **서버 본문이 그려진 다음 프레임**에서
 * 네이티브 시작 화면을 해제한다. 해제 권한은 같은 웹 성공 신호(진입 HARD LOCK H1 ①) — 시점만 앞당김, 타이머 없음.
 * - 인트로가 해제를 맡는 문서(계약 §9)면 하지 않는다 — 판단은 단일 모듈 `getLaunchDestination`.
 * - 기록·앱 준비(`markAppReady`)·미뤄 둔 요청 시작은 화면 준비 뒤 기존 경로(`tryDismissNativeSplash`) 그대로.
 * - G1 (Owner 2026-11-18 승인 · docs/audit/app-entry-device-fail-root-cause-design-2026-11-17.md §8·§9): Android 앱 안
 *   덮개(빌드 69~)가 있는 실행도 이 신호로 걷는다. WebView 는 덮개 아래에서 그리지 않고, 덮개를 걷는 프레임에 첫 내용
 *   그리기(샤오미 0.6~1.1초)가 함께 일어나 그 프레임이 끝날 때까지 덮개가 남는다 → 흰 화면 0 · 홈 시간은 덮개 없는 P3 와 같음.
 *   (빌드 69 + 「덮개면 P3 건너뜀」 실측: 덮개가 hydration 뒤에 걷혀 홈이 0.3~1.1초 늦었다.)
 * 호출: `instrumentation-client.ts`(hydration 전 실행).
 */
export function releaseNativeSplashAtServerBodyFrame(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (nativeSplashBridgesDismissed || splashDismissAttempted) return;
  if (!isServerBodySplashReleasePath(window.location.pathname)) return;
  if (getLaunchDestination().destination !== "community") return;
  /**
   * 방식 A (Owner 「방식 A」 2026-11-18 · docs/audit/app-entry-device-fail-root-cause-design-2026-11-17.md §14-2):
   * Android 앱 안 덮개 실행은 여기서 해제하지 않는다 — hydration 뒤 첫 목적지 화면 준비 하나로 걷어, 보이는 첫 그림이
   * hydration 뒤 화면(지난 실행 값 F3 포함)이 되게 한다. 덮개는 네이티브가 화면 커밋 확인 뒤에 걷는다(흰 화면 0 · 실측 0/34).
   * 서버 본문 단계에서 걷으면 첫 화면이 약 0.8초 동안 여러 번 바뀌었고(§13-3), 커밋 확인 없이 걷으면 흰 화면이 났다(§13-2).
   * 덮개 없는 실행(통화·알림·딥링크)·빌드 70 이하·iOS 는 P3 그대로.
   */
  if (isNativeSplashCoverActive()) return;
  if (typeof requestAnimationFrame !== "function" || typeof performance?.getEntriesByName !== "function") return;
  /**
   * 「빈 화면 아닌 첫 그림」 = 첫 글자 표시(FCP) 이후 — 글꼴이 늦게 붙어 글자 없는 프레임에서 걷히지 않게.
   * FCP 알림(PerformanceObserver)은 hydration 작업 뒤로 밀려 늦으므로, 프레임마다 FCP 기록을 직접 확인한다.
   * 서버 본문 존재 판단도 그 시점에(이 훅은 문서 해석 중에 돌 수 있음). 타이머 없음 — 기존 경로가 먼저 해제하면 멈춘다.
   */
  const tick = () => {
    if (nativeSplashBridgesDismissed || splashDismissAttempted) return;
    if (performance.getEntriesByName("first-contentful-paint").length === 0) {
      requestAnimationFrame(tick);
      return;
    }
    if (!isServerBodySplashReleasePath(window.location.pathname) || !hasServerRenderedBody(document)) return;
    // 재설계 A: 알림 목적지가 있는 시작이면 홈 첫 그림에서 해제하지 않는다(동기 판단 — 기다림 없음).
    if (!mayReleaseLaunchSplashAt(window.location.pathname)) return;
    // 진입 감사 OS-2·OS-4: 직전 화면 복원·안전 진입으로 옮겨 갈 문서는 시작 주소에서 해제하지 않는다.
    if (!mayReleaseForLifecycleNav(window.location.pathname)) return;
    requestAnimationFrame(() => {
      if (nativeSplashBridgesDismissed || splashDismissAttempted) return;
      setMetric("serverBodySplashRelease", nowMs());
      dismissNativeSplashBridges("serverBodyFirstFrame");
    });
  };
  requestAnimationFrame(tick);
}

function tryAuthShellSplashFallback(): void {
  if (splashDismissAttempted) return;
  if (!isSplashAuthShellFallbackPath(readBootPathname())) return;
  tryDismissNativeSplash("auth_shell_fallback");
}

export function markBootMetricsFirstPaint(): void {
  setMetric("firstPaint", nowMs());
  tryAuthShellSplashFallback();
  void recordPaintTimingFromObserver();
}

async function recordPaintTimingFromObserver(): Promise<void> {
  if (typeof PerformanceObserver === "undefined") return;
  try {
    const entries = performance.getEntriesByType("paint");
    const fp = entries.find((e) => e.name === "first-paint");
    if (fp && ensureMetrics().firstPaint == null) {
      ensureMetrics().firstPaint = fp.startTime;
    }
  } catch {
    /* ignore */
  }
}

export function markBootMetricsReactMounted(): void {
  setMetric("reactMounted", nowMs());
}

let shellReadyMarked = false;
let initialDestinationVisualReadyMarked = false;
const shellReadyWaiters: Array<() => void> = [];

function flushShellReadyWaiters(): void {
  const waiters = shellReadyWaiters.splice(0, shellReadyWaiters.length);
  for (const run of waiters) {
    try {
      run();
    } catch {
      /* ignore */
    }
  }
}

/**
 * Main App Shell mounted — metric/cache gate only.
 * Does not dismiss Native First Entry; destination visual readiness owns that.
 */
export function markBootMetricsShellReady(): void {
  if (shellReadyMarked) return;
  shellReadyMarked = true;
  const t = nowMs();
  setMetric("shellReady", t);
  setMetric("homeVisible", t);
  flushShellReadyWaiters();
}

/**
 * Initial destination has a legitimate nonblank browser frame ready to replace Native FE.
 * This is the single-purpose HOME_PRESENTATION_READY producer for Intro handoff.
 * Not API completion, image completion, interactivity, network idle, shellReady alone,
 * React mounted, or DOM ready.
 */
export function markInitialDestinationVisualReady(): void {
  // Every painted destination frame is reported (Intro exit handoff waits for it); OS release below stays once.
  if (typeof window !== "undefined") noteDestinationShellFrame(window.location.pathname);
  releaseForInitialDestination();
}

/** OS 해제 판정(1회). 화면 변경 재판정(설계 23-9)은 프레임 기록 없이 이것만 다시 부른다. */
function releaseForInitialDestination(): void {
  if (initialDestinationVisualReadyMarked) return;
  // Intro contract §9: when the launch destination is INTRO, Community's initial-destination
  // signal does not own the OS release (Community is normally not even mounted then — DEFERRED MOUNT).
  if (getLaunchOsReleaseOwner() !== "community") return;
  // 재설계 A: 알림 목적지가 있으면 그 경로가 그려질 때(이 함수가 경로마다 다시 불림) 또는 수신자가
  // 이동 아닌 결과로 끝낼 때까지 해제하지 않는다. 판단은 동기 — 기다림·비동기 호출 없음.
  if (typeof window !== "undefined" && !mayReleaseLaunchSplashAt(window.location.pathname)) {
    armReleaseOnLaunchPushHandled();
    return;
  }
  // 설계 23-9: 목적지 경로여도 화면이 목적지 자리 표시(로그인 확인 중·채팅방 입장 대기·채팅방 화면 없음)면
  // 해제하지 않는다 — 화면이 바뀔 때 다시 판정. 상한 = 알림 수신자의 기존 8초 확인(넘으면 markLaunchPushHandled).
  // 감사 2026-11-26 D3: 직전 화면 복원(생명주기 이동)으로 도착한 목적지도 같은 판정 — 상한은 이동 쪽이 건다(8초).
  if (
    typeof window !== "undefined" &&
    (isLaunchPushHoldActive() || isLifecycleNavDestinationPaintHoldActive(window.location.pathname)) &&
    isLaunchDestinationPaintPending(window.location.pathname)
  ) {
    if (isLaunchPushHoldActive()) armReleaseOnLaunchPushHandled();
    watchLaunchDestinationPaint(scheduleDestinationPaintRecheck);
    return;
  }
  // 진입 감사 OS-2·OS-4: 생명주기 이동이 예정이면 시작 주소에서는 해제하지 않는다 — 이동하지 않기로 정해지면 그때 해제.
  if (typeof window !== "undefined" && !mayReleaseForLifecycleNav(window.location.pathname)) {
    armReleaseOnLifecycleNavSettled();
    return;
  }
  initialDestinationVisualReadyMarked = true;
  stopWatchingLaunchDestinationPaint();
  setMetric("initialDestinationVisualReady", nowMs());
  notifyNativeHomePresentationReady();
  tryDismissNativeSplash("initialDestinationVisualReady");
}

/** 설계 23-9 — 화면 변경이 몰려도 한 프레임에 한 번만 다시 판정. */
let destinationPaintRecheckScheduled = false;
function scheduleDestinationPaintRecheck(): void {
  if (destinationPaintRecheckScheduled || initialDestinationVisualReadyMarked) return;
  destinationPaintRecheckScheduled = true;
  const run = () => {
    destinationPaintRecheckScheduled = false;
    releaseForInitialDestination();
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
  else run();
}

let lifecycleNavReleaseArmed = false;
function armReleaseOnLifecycleNavSettled(): void {
  if (lifecycleNavReleaseArmed) return;
  lifecycleNavReleaseArmed = true;
  onLifecycleNavHoldSettled(() => markInitialDestinationVisualReady());
}

let launchPushReleaseArmed = false;
function armReleaseOnLaunchPushHandled(): void {
  if (launchPushReleaseArmed) return;
  launchPushReleaseArmed = true;
  onLaunchPushHandled(() => markInitialDestinationVisualReady());
}

/**
 * Intro contract §9 — the INTRO destination's first meaningful painted frame releases the OS.
 * Same native path as the Community release (homePresentationReady + dismissSplash), once.
 * Only the current owner can release; returns false when INTRO does not own the release.
 */
export function releaseOsForLaunchIntro(): boolean {
  if (getLaunchOsReleaseOwner() !== "intro") return false;
  if (initialDestinationVisualReadyMarked) return false;
  initialDestinationVisualReadyMarked = true;
  setMetric("initialDestinationVisualReady", nowMs());
  notifyNativeHomePresentationReady();
  tryDismissNativeSplash("launchIntroFirstFrame");
  return true;
}

/**
 * Notify native Intro runtime that Home is presentation-ready.
 * Consumer: Android MainActivity DibayBootBridge (REBUILD 14 ZERO: no iOS StartupBridge).
 */
function notifyNativeHomePresentationReady(): void {
  if (typeof window === "undefined") return;
  if (typeof console !== "undefined" && typeof console.info === "function") {
    console.info("[dibay-boot] HOME_PRESENTATION_READY producer=initialDestinationVisualReady");
  }
  void (async () => {
    try {
      const bridge = (
        window as unknown as {
          DibayBootBridge?: {
            homePresentationReady?: () => void;
          };
          webkit?: {
            messageHandlers?: {
              DibayBootBridge?: { postMessage: (msg: unknown) => void };
            };
          };
        }
      ).DibayBootBridge;
      if (bridge?.homePresentationReady) {
        bridge.homePresentationReady();
        return;
      }
      const wk = (
        window as unknown as {
          webkit?: {
            messageHandlers?: {
              DibayBootBridge?: { postMessage: (msg: unknown) => void };
            };
          };
        }
      ).webkit?.messageHandlers?.DibayBootBridge;
      if (wk?.postMessage) {
        wk.postMessage({ action: "homePresentationReady" });
      }
    } catch {
      /* ignore — native may not be present on web */
    }
  })();
}

export function isInitialDestinationVisualReady(): boolean {
  return initialDestinationVisualReadyMarked;
}

/** True after ConditionalAppShell (or auth splash fallback) marked ready. */
export function isAppShellReady(): boolean {
  return shellReadyMarked;
}

/**
 * Run after shellReady so cold-start feed/network does not race splash hydrate.
 * If shell is already ready, runs on next macrotask.
 */
export function whenAppShellReady(run: () => void): () => void {
  if (typeof window === "undefined") {
    run();
    return () => undefined;
  }
  if (shellReadyMarked) {
    const t = window.setTimeout(run, 0);
    return () => window.clearTimeout(t);
  }
  shellReadyWaiters.push(run);
  return () => {
    const i = shellReadyWaiters.indexOf(run);
    if (i >= 0) shellReadyWaiters.splice(i, 1);
  };
}

/** @deprecated use markBootMetricsShellReady — kept for import stability */
export function markBootMetricsHomeVisible(): void {
  markBootMetricsShellReady();
}

export function markBootMetricsApiDone(): void {
  setMetric("apiDone", nowMs());
}

export function markBootMetricsThumbnailVisible(): void {
  setMetric("thumbnailVisible", nowMs());
}

let bootThumbRequested = false;
let bootThumbLoaded = false;
let bootThumbDecoded = false;

/** First feed LCP thumb — metrics only, not a render gate. */
export function markBootMetricsThumbnailRequested(): void {
  if (bootThumbRequested) return;
  bootThumbRequested = true;
  setMetric("thumbnailRequested", nowMs());
}

export function markBootMetricsThumbnailLoaded(): void {
  if (bootThumbLoaded) return;
  bootThumbLoaded = true;
  setMetric("thumbnailLoaded", nowMs());
  markBootMetricsThumbnailVisible();
}

export function markBootMetricsThumbnailDecoded(): void {
  if (bootThumbDecoded) return;
  bootThumbDecoded = true;
  setMetric("thumbnailDecoded", nowMs());
}

export function getDibayBootMetrics(): Readonly<DibayBootMetrics> {
  return { ...ensureMetrics() };
}
