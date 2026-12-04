/**
 * 앱 켜 둔 뒤 진입 — 하단 메뉴 멈춤·깜박임 근본 수정 (설계 `app-resume-nav-flicker-design-2026-12-04` · Owner 「승인, 구현」 2026-12-04).
 * 문자열이 아니라 동작(요청 끊기·거부 처리 순서·감시 다시 이동 순서·기록 정규화)을 잠근다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetRouterTransitionTrackerForTest,
  hasPendingRouterTransition,
  noteRouterTransitionStart,
} from "@/lib/next/router-transition-tracker";
import {
  __resetRscNavigationDeadlineForTest,
  abortPendingFullPrefetchBeforeNavigation,
  hasPendingFullPrefetchFor,
  readSameOriginNetworkSnapshot,
  resolveRscFullPrefetchPath,
  wrapFetchWithRscNavigationDeadline,
} from "@/lib/net/rsc-navigation-deadline.client";
import {
  __resetBottomNavControllerForTest,
  BOTTOM_NAV_SETTLE_WATCHDOG_MS,
  beginBottomNavShowing,
  getBottomNavControllerState,
  registerBottomNavRetainedRetry,
} from "@/lib/main-menu/bottom-nav-controller";
import { sanitizeEntryTelemetryEvent, ENTRY_TELEMETRY_SCHEMA_VERSION } from "@/lib/telemetry/entry-telemetry-contract";
import {
  __resetWebUpdateReloadFlagForTest,
  isWebUpdateReloadInProgress,
  markWebUpdateReloadInProgress,
  redirectWebUpdateReloadToTappedHref,
} from "@/lib/startup/web-update-reload-flag";

const HERE = "https://samarket.vercel.app/market";
const FULL_PREFETCH_INIT: RequestInit = { headers: { rsc: "1", "next-router-state-tree": "x" }, priority: "low" };
const NAV_INIT: RequestInit = { headers: { rsc: "1", "next-router-state-tree": "x" } };

/** 응답이 오지 않는 요청 — 끊으면 AbortError 로 실패 */
function hangingFetch(): typeof fetch {
  return ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_res, rej) => {
      init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
    })) as typeof fetch;
}

function wrap(base: typeof fetch) {
  return wrapFetchWithRscNavigationDeadline(base, {
    deadlineMs: 8_000,
    currentHref: () => HERE,
    hasLiveCall: () => false,
    onStall: () => {},
  });
}

describe("1-1 전체 미리받기 판정", () => {
  it("헤더 없이 우선순위 low 인 rsc 요청만 대상 — 같은 경로도 포함(누를 탭 경로)", () => {
    expect(resolveRscFullPrefetchPath("/philife?_rsc=1", FULL_PREFETCH_INIT, HERE)).toBe("/philife");
    expect(resolveRscFullPrefetchPath(new URL("/stores/", HERE), FULL_PREFETCH_INIT, HERE)).toBe("/stores");
  });
  it("화면 이동(auto)·구간 미리받기(next-router-prefetch)·서버 액션·signal 있음·다른 출처·통화 경로 = 아님", () => {
    expect(resolveRscFullPrefetchPath("/philife", NAV_INIT, HERE)).toBeNull();
    expect(
      resolveRscFullPrefetchPath("/philife", { headers: { rsc: "1", "next-router-prefetch": "1" }, priority: "low" }, HERE)
    ).toBeNull();
    expect(resolveRscFullPrefetchPath("/philife", { headers: { rsc: "1", "next-action": "a" }, priority: "low" }, HERE)).toBeNull();
    expect(
      resolveRscFullPrefetchPath("/philife", { ...FULL_PREFETCH_INIT, signal: new AbortController().signal }, HERE)
    ).toBeNull();
    expect(resolveRscFullPrefetchPath("https://example.com/philife", FULL_PREFETCH_INIT, HERE)).toBeNull();
    expect(resolveRscFullPrefetchPath("/community-messenger/calls/1", FULL_PREFETCH_INIT, HERE)).toBeNull();
  });
});

describe("1-1 누르는 순간 멈춘 미리받기를 끊고, Next 의 거부 처리가 끝난 뒤 이동", () => {
  afterEach(() => __resetRscNavigationDeadlineForTest());

  it("응답 머리 전 미리받기 → 끊음 → 기다리던 쪽(Next 3단 await 흉내)의 거부 처리가 먼저 끝난 뒤 알림", async () => {
    const wrapped = wrap(hangingFetch());
    let entryStatus: "pending" | "rejected" = "pending";
    /** Next: createFetch → fetchPrefetchResponse → fetchSegmentPrefetchesUsingDynamicRequest try/catch */
    const createFetch = async () => await wrapped("/philife?_rsc=1", FULL_PREFETCH_INIT);
    const fetchPrefetchResponse = async () => await createFetch();
    void (async () => {
      try {
        await fetchPrefetchResponse();
      } catch {
        entryStatus = "rejected";
      }
    })();
    expect(hasPendingFullPrefetchFor("/philife")).toBe(true);
    const settle = abortPendingFullPrefetchBeforeNavigation("/philife/");
    expect(settle).not.toBeNull();
    await settle;
    /** 이동은 이 뒤에 나간다 — 칸이 이미 거부라 이동이 자기 요청을 낸다(빈 화면 아님) */
    expect(entryStatus).toBe("rejected");
    expect(hasPendingFullPrefetchFor("/philife")).toBe(false);
  });

  it("응답 머리를 받은 미리받기는 끊지 않는다(이동이 그 결과를 쓴다) · 끊을 것 없으면 null = 바로 이동", async () => {
    const base = (async () => new Response("ok", { status: 200 })) as unknown as typeof fetch;
    const wrapped = wrap(base);
    await wrapped("/stores?_rsc=1", FULL_PREFETCH_INIT);
    expect(hasPendingFullPrefetchFor("/stores")).toBe(false);
    expect(abortPendingFullPrefetchBeforeNavigation("/stores")).toBeNull();
    expect(abortPendingFullPrefetchBeforeNavigation("/mypage")).toBeNull();
  });

  it("다른 경로의 미리받기는 끊지 않는다", async () => {
    const wrapped = wrap(hangingFetch());
    void wrapped("/philife?_rsc=1", FULL_PREFETCH_INIT).catch(() => undefined);
    expect(abortPendingFullPrefetchBeforeNavigation("/stores")).toBeNull();
    expect(hasPendingFullPrefetchFor("/philife")).toBe(true);
  });

  it("같은 출처 요청 관측 — 진행 중 수·마지막 성공 시각(기록용, 동작 무관)", async () => {
    let release: (r: Response) => void = () => {};
    const base = ((input: RequestInfo | URL) =>
      String(input).includes("slow")
        ? new Promise<Response>((r) => {
            release = r;
          })
        : Promise.resolve(new Response("ok", { status: 200 }))) as typeof fetch;
    const wrapped = wrap(base);
    const slow = wrapped("/api/slow");
    expect(readSameOriginNetworkSnapshot().inflight).toBe(1);
    await wrapped("/api/fast");
    expect(readSameOriginNetworkSnapshot().sinceOkMs).not.toBeNull();
    release(new Response("ok", { status: 200 }));
    await slow;
    expect(readSameOriginNetworkSnapshot().inflight).toBe(0);
  });

  it("이 경로로 이미 시작된(주소 반영 전) 이동이 있으면 끊지 않는다 — 그 이동이 이 미리받기를 기다린다(재감사)", () => {
    const wrapped = wrap(hangingFetch());
    void wrapped("/philife?_rsc=1", FULL_PREFETCH_INIT).catch(() => undefined);
    /** 화면은 아직 /market (주소 반영 전) */
    vi.stubGlobal("window", { location: { pathname: "/market", href: HERE } });
    noteRouterTransitionStart("/philife");
    try {
      expect(hasPendingRouterTransition()).toBe(true);
      expect(abortPendingFullPrefetchBeforeNavigation("/philife")).toBeNull();
      expect(hasPendingFullPrefetchFor("/philife")).toBe(true);
      /** 다른 경로로 시작된 이동은 이 경로 미리받기를 쓰지 않는다 → 끊음 */
      noteRouterTransitionStart("/stores");
      expect(abortPendingFullPrefetchBeforeNavigation("/philife")).not.toBeNull();
    } finally {
      __resetRouterTransitionTrackerForTest();
      vi.unstubAllGlobals();
    }
  });

  it("탭 A 이동 요청 뒤 탭 B 이동 요청이 시작되면 A 는 상한으로 끊지 않는다 — A 주소 문서 이동 방지(재감사)", async () => {
    vi.useFakeTimers();
    try {
      const wrapped = wrap(hangingFetch());
      let aFailed = false;
      void wrapped("/philife?_rsc=1", NAV_INIT).catch(() => {
        aFailed = true;
      });
      vi.advanceTimersByTime(1_000);
      void wrapped("/stores?_rsc=1", NAV_INIT).catch(() => undefined);
      await vi.advanceTimersByTimeAsync(8_000);
      for (let i = 0; i < 10; i++) await Promise.resolve();
      expect(aFailed).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("1-3 보관 화면이 보이고 진행 중 이동이 없을 때만 다시 이동 1번 — 옛 요청은 끊지 않는다", () => {
  let navigated: string[] = [];
  let order: string[] = [];
  let atScreen = true;
  beforeEach(() => {
    atScreen = true;
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
    navigated = [];
    order = [];
    __resetBottomNavControllerForTest({
      documentNavigate: (h) => navigated.push(h),
      routerStateAtScreen: () => atScreen,
    });
  });
  afterEach(() => {
    __resetBottomNavControllerForTest();
    vi.useRealTimers();
  });

  it("만료 → 다시 이동(문서 이동 0) → 다시 8초 넘기면 그때 문서 이동 1번", () => {
    registerBottomNavRetainedRetry({
      isRetainedVisible: (p) => p === "/philife",
      retry: (h) => order.push(`retry:${h}`),
    });
    beginBottomNavShowing({ tabId: "lounge", href: "/philife", fromPath: "/market" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS);
    expect(order).toEqual(["retry:/philife"]);
    expect(navigated).toEqual([]);
    expect(getBottomNavControllerState().phase).toBe("showing");
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS);
    expect(navigated).toEqual(["/philife"]);
    expect(order.filter((o) => o.startsWith("retry")).length).toBe(1);
  });

  it("이동이 이미 시작돼 주소 반영을 기다리는 중이면 다시 이동하지 않고 예전처럼 문서 이동(재감사 — 같은 주소 다시 이동은 멈춘 칸을 다시 씀)", () => {
    atScreen = false;
    registerBottomNavRetainedRetry({ isRetainedVisible: () => true, retry: (h) => order.push(`retry:${h}`) });
    beginBottomNavShowing({ tabId: "lounge", href: "/philife", fromPath: "/market" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS);
    expect(order).toEqual([]);
    expect(navigated).toEqual(["/philife"]);
  });

  it("다른 탭으로 바꾸면 그 탭은 다시 이동 기회가 있다", () => {
    registerBottomNavRetainedRetry({ isRetainedVisible: () => true, retry: (h) => order.push(`retry:${h}`) });
    beginBottomNavShowing({ tabId: "lounge", href: "/philife", fromPath: "/market" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS);
    beginBottomNavShowing({ tabId: "stores", href: "/stores", fromPath: "/market" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS);
    expect(order).toEqual(["retry:/philife", "retry:/stores"]);
  });

  it("보관 화면이 없으면 지금처럼 바로 문서 이동", () => {
    registerBottomNavRetainedRetry({ isRetainedVisible: () => false, retry: (h) => order.push(`retry:${h}`) });
    beginBottomNavShowing({ tabId: "chat", href: "/community-messenger", fromPath: "/market" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS);
    expect(order).toEqual([]);
    expect(navigated).toEqual(["/community-messenger"]);
  });
});

describe("1-4 새 배포 새로고침 중 누른 탭 → 누른 주소로 문서 이동, 새 문서가 그 주소를 유지", () => {
  const store = new Map<string, string>();
  const replace = vi.fn();
  beforeEach(() => {
    store.clear();
    replace.mockReset();
    __resetWebUpdateReloadFlagForTest();
    vi.stubGlobal("window", {
      location: { replace },
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    __resetWebUpdateReloadFlagForTest();
  });

  it("새로고침이 실제로 안 일어나면 15초 뒤 표시가 풀린다(이후 탭이 모두 문서 이동이 되지 않게)", () => {
    vi.useFakeTimers();
    try {
      markWebUpdateReloadInProgress();
      vi.advanceTimersByTime(15_000);
      expect(isWebUpdateReloadInProgress()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("새로고침 중이 아니면 처리하지 않음(평소 이동)", () => {
    expect(redirectWebUpdateReloadToTappedHref("/stores", "/stores")).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });

  it("새로고침 중이면 누른 주소로 replace · 「누른 주소 유지」 표시가 그 주소로 남음", async () => {
    markWebUpdateReloadInProgress();
    expect(isWebUpdateReloadInProgress()).toBe(true);
    expect(redirectWebUpdateReloadToTappedHref("/stores?x=1", "/stores")).toBe(true);
    expect(replace).toHaveBeenCalledWith("/stores?x=1");
    const { consumePlannedReloadKeepCurrent } = await import("@/lib/lifecycle/planned-reload-keep-current");
    expect(consumePlannedReloadKeepCurrent("/stores")).toBe(true);
  });
});

describe("4단계 기록 — 새 실패 분류·멈춤 상세가 서버 정규화를 통과", () => {
  const base = {
    v: ENTRY_TELEMETRY_SCHEMA_VERSION,
    run: "r1",
    seq: 1,
    kind: "resume",
    ev: "failure",
    platform: "android",
    ageMs: 1000,
    hiddenMs: 400_000,
  };
  it("nav_watchdog 상세(waitedOn·inflight·sinceOkMs·prefetchAborted·router_retry) 보존", () => {
    const e = sanitizeEntryTelemetryEvent({
      ...base,
      failure: "nav_watchdog",
      stall: {
        waitedMs: 8000,
        sinceShownMs: 10,
        target: "community",
        result: "router_retry",
        waitedOn: "prefetch_head",
        inflight: 7,
        sinceOkMs: 12_000,
        prefetchAborted: true,
      },
    });
    expect(e?.hiddenMs).toBe(400_000);
    expect(e?.stall).toEqual({
      waitedMs: 8000,
      sinceShownMs: 10,
      target: "community",
      result: "router_retry",
      waitedOn: "prefetch_head",
      inflight: 7,
      sinceOkMs: 12_000,
      prefetchAborted: true,
    });
  });
  it.each(["segment_error", "messenger_error", "shell_piece_error", "nav_held"])("실패 분류 %s 허용", (failure) => {
    expect(sanitizeEntryTelemetryEvent({ ...base, failure })?.failure).toBe(failure);
  });
});
