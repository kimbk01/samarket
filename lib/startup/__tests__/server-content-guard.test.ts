// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildPreHydrationGuardScript } from "@/lib/startup/pre-hydration-guard-script";
import {
  PARTIAL_LOAD_NOTICE_ID,
  SERVER_CONTENT_ATTR,
  __resetUserInteractedForTest,
  hasNativeShellSignal,
  isWebDocumentWithServerContent,
} from "@/lib/startup/server-content-guard";

/**
 * 구글 렌더 증거 설계 F2 (`docs/marketing/seo-render-chunk-guard-design-2026-12-03.md`) — 동작 시험.
 * 시작 가드 문자열을 jsdom 에서 실제로 실행해 조각 실패 이벤트를 보낸다.
 */
const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
type W = Record<string, unknown>;

function runGuard() {
  // eslint-disable-next-line no-new-func
  new Function(buildPreHydrationGuardScript("abc1234"))();
}

function failChunk() {
  const s = document.createElement("script");
  s.src = "https://dibay.app/_next/static/chunks/x.js";
  document.head.appendChild(s);
  s.dispatchEvent(new Event("error"));
}

describe("앱 셸 판정 — 신호가 하나라도 있으면 앱(보수적)", () => {
  it("웹 브라우저 = 신호 없음", () => {
    expect(hasNativeShellSignal({})).toBe(false);
    expect(hasNativeShellSignal({ Capacitor: { getPlatform: () => "web", isNativePlatform: () => false } })).toBe(false);
  });
  it("Android 브리지·iOS 브리지·시작 브리지·Capacitor 플랫폼 중 하나면 앱", () => {
    expect(hasNativeShellSignal({ androidBridge: {} })).toBe(true);
    expect(hasNativeShellSignal({ webkit: { messageHandlers: { bridge: {} } } })).toBe(true);
    expect(hasNativeShellSignal({ DibayBootBridge: {} })).toBe(true);
    expect(hasNativeShellSignal({ Capacitor: { getPlatform: () => "ios" } })).toBe(true);
    // remote server.url WebView: getPlatform 이 web 이어도 iOS 브리지면 앱
    expect(hasNativeShellSignal({ Capacitor: { getPlatform: () => "web" }, webkit: { messageHandlers: { bridge: {} } } })).toBe(true);
  });
});

describe("시작 가드 — 조각 실패 (실행 시험)", () => {
  const reload = vi.fn();
  beforeEach(() => {
    document.documentElement.innerHTML = "<head></head><body></body>";
    document.documentElement.lang = "ko";
    sessionStorage.clear();
    for (const k of ["androidBridge", "webkit", "DibayBootBridge", "Capacitor", "__dibayBootMetrics"]) delete (window as unknown as W)[k];
    Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, reload } });
    reload.mockClear();
    Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: () => true });
  });
  afterEach(() => vi.restoreAllMocks());

  it("웹 + 서버 본문 표시 → 새로고침·전체 덮개 없음, 위쪽 띠만, 본문 그대로", () => {
    document.body.innerHTML = `<main ${SERVER_CONTENT_ATTR}=""><h1>필리핀 생활 정보</h1><a href="/philife/1">글</a></main>`;
    runGuard();
    failChunk();
    expect(reload).not.toHaveBeenCalled();
    expect(document.getElementById("dibay-boot-guard-error")).toBeNull();
    const bar = document.getElementById(PARTIAL_LOAD_NOTICE_ID);
    expect(bar).not.toBeNull();
    expect(bar!.textContent).toContain("일부 기능을 불러오지 못했어요");
    expect(document.querySelector("h1")?.textContent).toBe("필리핀 생활 정보");
  });

  it("웹 + 표시 없음(회색 첫 화면) → 지금 그대로: 첫 실패 새로고침", () => {
    document.body.innerHTML = `<main><div data-main-shell-document-loading=""></div></main>`;
    runGuard();
    failChunk();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.getElementById(PARTIAL_LOAD_NOTICE_ID)).toBeNull();
  });

  it("앱(Android 브리지) + 서버 본문 표시 → 지금 그대로: 새로고침(OS 시작 화면 탈출 장치 유지)", () => {
    (window as unknown as W).androidBridge = {};
    document.body.innerHTML = `<main ${SERVER_CONTENT_ATTR}=""><h1>홈</h1></main>`;
    runGuard();
    failChunk();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(document.getElementById(PARTIAL_LOAD_NOTICE_ID)).toBeNull();
  });

  it("앱 + 문서 읽는 중 → 미루지 않고 바로 새로고침 (재감사 차단 1)", () => {
    (window as unknown as W).androidBridge = {};
    document.body.innerHTML = `<main ${SERVER_CONTENT_ATTR}=""><h1>홈</h1></main>`;
    const rs = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    runGuard();
    failChunk();
    expect(reload).toHaveBeenCalledTimes(1);
    rs.mockRestore();
  });

  it("웹 + 문서 읽는 중 → 본문이 들어온 뒤(DOMContentLoaded) 판정 — 그때 표시가 있으면 띠", () => {
    document.body.innerHTML = "";
    const rs = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    runGuard();
    failChunk();
    expect(reload).not.toHaveBeenCalled();
    expect(document.getElementById(PARTIAL_LOAD_NOTICE_ID)).toBeNull();
    document.body.innerHTML = `<main ${SERVER_CONTENT_ATTR}=""><h1>필리핀 정보</h1></main>`;
    rs.mockRestore();
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(reload).not.toHaveBeenCalled();
    expect(document.getElementById(PARTIAL_LOAD_NOTICE_ID)).not.toBeNull();
  });

  it("앱 + 같은 빌드 두 번째 실패 → 지금 그대로: 전체 오류 안내", () => {
    (window as unknown as W).androidBridge = {};
    sessionStorage.setItem("dibay:boot-guard:reloaded-sha", "abc1234");
    document.body.innerHTML = `<main ${SERVER_CONTENT_ATTR}=""><h1>홈</h1></main>`;
    runGuard();
    failChunk();
    expect(reload).not.toHaveBeenCalled();
    expect(document.getElementById("dibay-boot-guard-error")).not.toBeNull();
  });
});

describe("마운트 뒤 판정·연결", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    for (const k of ["androidBridge", "webkit", "DibayBootBridge", "Capacitor"]) delete (window as unknown as W)[k];
  });
  it("isWebDocumentWithServerContent: 웹+표시+사용자 누르기 전만 true (재감사 2)", () => {
    __resetUserInteractedForTest(false);
    expect(isWebDocumentWithServerContent()).toBe(false);
    document.body.innerHTML = `<div ${SERVER_CONTENT_ATTR}=""></div>`;
    expect(isWebDocumentWithServerContent()).toBe(true);
    __resetUserInteractedForTest(true);
    expect(isWebDocumentWithServerContent()).toBe(false);
    __resetUserInteractedForTest(false);
    (window as unknown as W).androidBridge = {};
    expect(isWebDocumentWithServerContent()).toBe(false);
  });
  it("조각 실패(AppBootProvider)·조각 멈춤(S4) 새로고침 앞에서 판정 — 오류 화면(error·global-error)·통화 경계는 무변경 (구조 확인)", () => {
    const boot = read("components/app/AppBootProvider.tsx");
    expect(boot).toMatch(/if \(isWebDocumentWithServerContent\(\)\) \{\s*showPartialLoadNotice\(\);\s*return;\s*\}\s*\/\/ R2-b[^\n]*\n\s*scheduleChunkReloadOncePerBuild\(\);/);
    const stall = read("lib/net/chunk-stall-observer.client.ts");
    expect(stall).toMatch(/if \(isWebDocumentWithServerContent\(\)\) \{\s*showPartialLoadNotice\(\);\s*return false;\s*\}/);
    for (const p of ["app/error.tsx", "app/global-error.tsx", "components/layout/providers/IncomingCallOverlayChunkBoundary.tsx"]) {
      expect(read(p), p).not.toContain("isWebDocumentWithServerContent");
    }
  });
  it("서버 본문 표시 위치 = 셸 본문 열(허용 목록만) · 손님 목록은 서버 시드 있을 때만 page · 키워드 화면 뿌리 (구조 확인)", () => {
    expect(read("components/layout/ConditionalAppShell.tsx")).toContain("{...{ [SERVER_CONTENT_ATTR]: isServerRenderedBodyPath(pathname) ? \"\" : undefined }}");
    expect(read("app/(main)/philife/page.tsx")).toContain("{initialGlobalFeed ? <span hidden {...{ [SERVER_CONTENT_ATTR]: \"\" }} /> : null}");
    expect(read("app/(main)/market/page.tsx")).toContain("{guestDocumentSeed ? <span hidden {...{ [SERVER_CONTENT_ATTR]: \"\" }} /> : null}");
    expect(read("lib/philife/resolve-philife-global-feed-initial-rsc.ts")).toContain("const GUEST_DEFAULT_SEED_TTL_MS = 15_000;");
    expect(read("components/seo/SeoLandingPage.tsx")).toContain("{...{ [SERVER_CONTENT_ATTR]: \"\" }}");
  });
});
