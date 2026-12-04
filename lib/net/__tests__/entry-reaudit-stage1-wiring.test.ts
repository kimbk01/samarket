// @vitest-environment jsdom
/**
 * 실제 설치 배선 — 설계 app-entry-reaudit-2026-12-04 10-4 1·2·3번 (Owner 「1단계 구현」 2026-12-04).
 * 시험용 바꿔 끼우기 없이 설치 함수·기본 연결로 확인한다.
 * - E3: 와이파이만 붙고 인터넷 없음(navigator.onLine=true · 네이티브 값 「없음」)에서도 이동을 보류한다.
 * - E2: 연결 복귀 신호가 오지 않아도 기기 `online` 신호로 다시 보낸다.
 * - 하단 탭 감시도 같은 판정(네이티브 값)으로 기다리고, 기기 `online` 순간부터 8초를 다시 센다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/call/own-live-call", () => ({ readOwnLiveCall: () => null }));
vi.mock("@/lib/telemetry/entry-telemetry.client", () => ({ noteNavigationStall: vi.fn() }));

import { installRscNavigationDeadline, hasRscNavigationHeldForConnectivity, __resetRscNavigationDeadlineForTest } from "@/lib/net/rsc-navigation-deadline.client";
import { isInternetUnavailable } from "@/lib/net/network-health.client";
import {
  BOTTOM_NAV_SETTLE_WATCHDOG_MS,
  beginBottomNavShowing,
  isBottomNavShowing,
  settleBottomNavForLocation,
} from "@/lib/main-menu/bottom-nav-controller";

type W = Window & { DibayBootBridge?: { internetValidated: () => string } };
let native = "0";

beforeEach(() => {
  native = "0";
  (window as W).DibayBootBridge = { internetValidated: () => native };
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => true });
});
afterEach(() => {
  delete (window as W).DibayBootBridge;
  __resetRscNavigationDeadlineForTest();
});

describe("인터넷 없음 단일 판정", () => {
  it("navigator 는 연결됨이어도 네이티브 값이 「없음」이면 인터넷 없음(E3)", () => {
    expect(isInternetUnavailable()).toBe(true);
    native = "1";
    expect(isInternetUnavailable()).toBe(false);
  });
});

describe("화면 이동 보류 — 설치 배선", () => {
  it("와이파이만 붙은 상태의 실패는 보류(E3) · 기기 online 신호에 다시 보냄(E2)", async () => {
    const ok = new Response("ok");
    let n = 0;
    const raw = vi.fn(() => (++n === 1 ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(ok)));
    window.fetch = raw as unknown as typeof fetch;
    window.history.replaceState(null, "", "/market");
    installRscNavigationDeadline();
    let done: unknown = "pending";
    void window.fetch("/home?_rsc=1", { headers: { rsc: "1" } }).then(
      (r) => (done = r),
      (e) => (done = e)
    );
    await vi.waitFor(() => expect(hasRscNavigationHeldForConnectivity()).toBe(true));
    expect(done).toBe("pending");
    native = "1";
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(done).toBe(ok));
    expect(raw).toHaveBeenCalledTimes(2);
  });
});

describe("하단 탭 감시 — 기본 연결", () => {
  it("보류된 이동을 기기 online 으로 다시 보낸 순간부터 8초 · 감시가 먼저 끊어 문서 이동 1번(직접 문서 이동 없음)", async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      const raw = vi.fn((_i: RequestInfo | URL, init?: RequestInit) =>
        ++n === 1
          ? Promise.reject(new TypeError("Failed to fetch"))
          : new Promise<Response>((_r, reject) =>
              init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
            )
      );
      window.fetch = raw as unknown as typeof fetch;
      window.history.replaceState(null, "", "/market");
      installRscNavigationDeadline();
      beginBottomNavShowing({ tabId: "home", href: "/home" });
      void window.fetch("/home?_rsc=1", { headers: { rsc: "1" } }).catch(() => undefined);
      await vi.advanceTimersByTimeAsync(0);
      expect(hasRscNavigationHeldForConnectivity()).toBe(true);
      await vi.advanceTimersByTimeAsync(4_000);
      native = "1";
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
      expect(raw).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(BOTTOM_NAV_SETTLE_WATCHDOG_MS - 1);
      expect(isBottomNavShowing()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      // 감시가 다시 보낸 요청을 끊음(Next 가 문서 이동 1번) → 컨트롤러는 idle
      expect(isBottomNavShowing()).toBe(false);
      settleBottomNavForLocation("/home");
    } finally {
      vi.useRealTimers();
    }
  });

  it("감시가 보류보다 먼저 기다리기 시작해도 보류 중이면 감시 60초 상한을 쓰지 않고 보류 상한에 맡긴다 — 2차 재감사 C", async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      const raw = vi.fn((_i: RequestInfo | URL, init?: RequestInit) =>
        ++n === 1
          ? Promise.reject(new TypeError("Failed to fetch"))
          : new Promise<Response>((_r, reject) =>
              init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
            )
      );
      window.fetch = raw as unknown as typeof fetch;
      window.history.replaceState(null, "", "/market");
      installRscNavigationDeadline();
      beginBottomNavShowing({ tabId: "home", href: "/home" });
      // 8초: 감시가 「인터넷 없음」(네이티브 값)으로 기다리기 시작 · 10초: 이동 요청 실패 → 보류
      await vi.advanceTimersByTimeAsync(10_000);
      let done: unknown = "pending";
      void window.fetch("/home?_rsc=1", { headers: { rsc: "1" } }).then(
        (r) => (done = r),
        (e) => (done = e)
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(hasRscNavigationHeldForConnectivity()).toBe(true);
      // 감시 기다림 시작 + 60초(=68초)를 지나도 보류 중이라 감시는 문서 이동하지 않음
      await vi.advanceTimersByTimeAsync(59_000);
      expect(isBottomNavShowing()).toBe(true);
      // 보류 60초 상한(70초): 브라우저는 연결됨 → 1번 다시 보냄(다시 보류 안 함)
      await vi.advanceTimersByTimeAsync(1_000);
      expect(raw).toHaveBeenCalledTimes(2);
      expect(done).toBe("pending");
      // 다시 보낸 요청이 8초 상한에 끊기면 실패를 Next 에 넘긴다(Next 문서 이동 1번) · 더 보내지 않음
      await vi.advanceTimersByTimeAsync(BOTTOM_NAV_SETTLE_WATCHDOG_MS);
      expect((done as DOMException).name).toBe("AbortError");
      expect(hasRscNavigationHeldForConnectivity()).toBe(false);
      await vi.advanceTimersByTimeAsync(BOTTOM_NAV_SETTLE_WATCHDOG_MS * 3);
      expect(raw).toHaveBeenCalledTimes(2);
      settleBottomNavForLocation("/home");
    } finally {
      vi.useRealTimers();
    }
  });
});

