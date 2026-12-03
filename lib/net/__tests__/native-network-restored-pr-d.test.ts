/**
 * PR D — 네이티브 인터넷 복귀 알림 (설계 docs/audit/resume-network-recovery-audit-2026-12-03.md §5-2 D9).
 * 웹 수신은 동작 시험(설치된 관찰기 + 가짜 window), 네이티브 연결은 구조 확인(코드 문자열 — 앱을 실행하지 않음).
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  NATIVE_NETWORK_AVAILABLE_EVENT,
  __resetNetworkHealthForTest,
  evaluateAfterDibayTrouble,
  getNetworkHealthState,
  installNetworkHealthObserver,
} from "@/lib/net/network-health.client";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  __resetNetworkHealthForTest();
});

describe("웹 수신 — 네이티브 알림은 online 과 같은 확인 순서", () => {
  it("문제 상태에서 네이티브 알림 → 1초 뒤 DIBAY 확인 요청 성공 → 정상 + 연결 복귀 신호", async () => {
    vi.useFakeTimers();
    const listeners = new Map<string, Array<() => void>>();
    const restored: string[] = [];
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    const win = {
      fetch: fetchMock,
      location: { origin: "https://samarket.vercel.app" },
      addEventListener: (t: string, fn: () => void) => listeners.set(t, [...(listeners.get(t) ?? []), fn]),
      dispatchEvent: (e: Event) => {
        restored.push((e as CustomEvent<{ source: string }>).detail?.source ?? e.type);
        return true;
      },
    };
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {} });
    Object.defineProperty(globalThis.navigator, "onLine", { configurable: true, get: () => true });
    installNetworkHealthObserver();
    await evaluateAfterDibayTrouble({ rawFetch: (async () => ({})) as unknown as typeof fetch, checkUrl: () => "x", now: () => 0, stallMs: 8000 });
    expect(getNetworkHealthState()).toBe("dibay_unreachable");
    expect(listeners.get(NATIVE_NETWORK_AVAILABLE_EVENT)).toHaveLength(1);
    listeners.get(NATIVE_NETWORK_AVAILABLE_EVENT)![0]!();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchMock).toHaveBeenCalledWith("/api/app/web-version", expect.objectContaining({ cache: "no-store" }));
    expect(getNetworkHealthState()).toBe("ok");
    expect(restored).toContain("health_ok");
  });
});

describe("구조 확인 — 네이티브가 같은 이벤트 이름을 보낸다", () => {
  it("Android·iOS 모두 dibay:native-network-available", () => {
    const android = readFileSync("android/app/src/main/java/com/dibay/app/MainActivity.java", "utf8");
    const ios = readFileSync("ios/App/App/DibayRootBridgeViewController.swift", "utf8");
    expect(NATIVE_NETWORK_AVAILABLE_EVENT).toBe("dibay:native-network-available");
    expect(android).toContain("new Event('dibay:native-network-available')");
    expect(ios).toContain("new Event('dibay:native-network-available')");
  });
  it("Android 오류 화면 자동 다시 열기는 통화 경로·통화 실행·진행 중 통화·렌더러 종료·웹 고장 제외, 오류 화면당 1회", () => {
    const src = readFileSync("android/app/src/main/java/com/dibay/app/MainActivity.java", "utf8");
    const fn = src.slice(src.indexOf("private void onInternetValidated("), src.indexOf("private void retryWebViewLoad()"));
    expect(fn).toContain("DibayStartupFaultPolicy.isCallRouteUrl(webViewLoadErrorShownUrl)");
    expect(fn).toContain("isCallLaunch(getIntent())");
    expect(fn).toContain("DibayActiveCallSessionManager.getActiveCallId()");
    expect(fn).toContain("!webViewRendererGone && !webViewLoadErrorNetworkAutoReopened");
    expect(fn).toContain('reason.startsWith("WEB_") || reason.startsWith("HTTP_") || "RENDER_PROCESS_GONE".equals(reason)');
  });
  it("iOS 앱 안 문서 처리는 통화 경로·통화 화면·시스템 통화 중 제외", () => {
    const src = readFileSync("ios/App/App/DibayRootBridgeViewController.swift", "utf8");
    expect(src).toContain("if Self.startupFaultIsCallRoute(url) || presentedViewController != nil { return true }");
    expect(src).toContain("return !CXCallObserver().calls.isEmpty");
  });
});
