/**
 * 화면 이동 요청 상한 관문 — 설계 docs/audit/idle-menu-freeze-design-2026-11-22.md §S2.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetRscNavigationDeadlineForTest,
  expireStalledRscNavigations,
  hasInflightRscNavigation,
  hasRscNavigationHeldForConnectivity,
  resolveRscNavigationDeadlineTarget,
  wrapFetchWithRscNavigationDeadline,
} from "@/lib/net/rsc-navigation-deadline.client";
import { NAVIGATION_STALL_DEADLINE_MS } from "@/lib/net/navigation-stall-policy";

const HERE = "https://samarket.vercel.app/market";
const nav = { headers: { rsc: "1", "next-router-state-tree": "x" } };

describe("대상 판정 — 모두 해당할 때만", () => {
  it("다른 경로로 가는 화면 이동 요청 = 대상", () => {
    expect(resolveRscNavigationDeadlineTarget("https://samarket.vercel.app/philife?_rsc=abc", nav, HERE)).toBe("/philife");
    expect(resolveRscNavigationDeadlineTarget(new URL("/mypage/", HERE), nav, HERE)).toBe("/mypage");
  });
  it("rsc 헤더 없음(일반 요청·/api) = 아님", () => {
    expect(resolveRscNavigationDeadlineTarget("/api/me/profile", {}, HERE)).toBeNull();
    expect(resolveRscNavigationDeadlineTarget("/philife", undefined, HERE)).toBeNull();
  });
  it("미리받기 = 아님", () => {
    expect(
      resolveRscNavigationDeadlineTarget("/philife", { headers: { rsc: "1", "next-router-prefetch": "1" } }, HERE)
    ).toBeNull();
  });
  it("전체 미리받기(헤더 없이 priority low) = 아님 — 2026-11-22 실기 결함", () => {
    expect(
      resolveRscNavigationDeadlineTarget(
        "/philife/97f8884d?_rsc=1",
        { headers: { rsc: "1", "next-router-state-tree": "x" }, priority: "low" },
        HERE
      )
    ).toBeNull();
    /** 화면 이동은 auto */
    expect(resolveRscNavigationDeadlineTarget("/philife", { ...nav, priority: "auto" }, HERE)).toBe("/philife");
  });
  it("서버 액션 = 아님", () => {
    expect(resolveRscNavigationDeadlineTarget("/philife", { headers: { rsc: "1", "next-action": "abc" } }, HERE)).toBeNull();
  });
  it("호출 쪽 signal 있음 = 아님", () => {
    expect(
      resolveRscNavigationDeadlineTarget("/philife", { ...nav, signal: new AbortController().signal }, HERE)
    ).toBeNull();
  });
  it("같은 경로(router.refresh·쿼리만 변경) = 아님 — 작성 중 화면 보호", () => {
    expect(resolveRscNavigationDeadlineTarget("/market?_rsc=1", nav, HERE)).toBeNull();
    expect(resolveRscNavigationDeadlineTarget("/market/?tab=x", nav, HERE)).toBeNull();
  });
  it("통화 경로(목표·지금) = 아님 — 통화 동작 무변경", () => {
    expect(resolveRscNavigationDeadlineTarget("/community-messenger/calls/1", nav, HERE)).toBeNull();
    expect(resolveRscNavigationDeadlineTarget("/market", nav, "https://samarket.vercel.app/call/x")).toBeNull();
  });
  it("다른 출처·Request 객체 = 아님", () => {
    expect(resolveRscNavigationDeadlineTarget("https://example.com/philife", nav, HERE)).toBeNull();
    expect(resolveRscNavigationDeadlineTarget(new Request("https://samarket.vercel.app/philife"), nav, HERE)).toBeNull();
  });
});

describe("상한 동작", () => {
  let stalls: { waitedMs: number; targetPath: string }[] = [];
  let liveCall = false;
  const deps = () => ({
    deadlineMs: NAVIGATION_STALL_DEADLINE_MS,
    currentHref: () => HERE,
    hasLiveCall: () => liveCall,
    onStall: (i: { waitedMs: number; targetPath: string }) => void stalls.push(i),
  });
  /** 끝나지 않는 요청 — 중단 신호가 오면 AbortError 로 끝난다 */
  const hangingFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    });
  }) as unknown as typeof fetch;

  beforeEach(() => {
    vi.useFakeTimers();
    stalls = [];
    liveCall = false;
    __resetRscNavigationDeadlineForTest();
  });
  afterEach(() => {
    __resetRscNavigationDeadlineForTest();
    vi.useRealTimers();
  });

  it("8초 안에 응답 없으면 중단(Next 는 실패 → 문서 이동으로 대체) · 계측 1건", async () => {
    const f = wrapFetchWithRscNavigationDeadline(hangingFetch, deps());
    const p = f("/philife?_rsc=1", nav);
    const settled = p.catch((e: unknown) => e);
    vi.advanceTimersByTime(NAVIGATION_STALL_DEADLINE_MS - 1);
    expect(stalls).toEqual([]);
    vi.advanceTimersByTime(1);
    const err = (await settled) as DOMException;
    expect(err.name).toBe("AbortError");
    expect(stalls).toEqual([{ waitedMs: NAVIGATION_STALL_DEADLINE_MS, targetPath: "/philife" }]);
  });

  it("제때 응답하면 그대로 — 타이머 해제·계측 0", async () => {
    const res = new Response("ok");
    const f = wrapFetchWithRscNavigationDeadline(vi.fn(async () => res) as unknown as typeof fetch, deps());
    await expect(f("/philife", nav)).resolves.toBe(res);
    vi.advanceTimersByTime(NAVIGATION_STALL_DEADLINE_MS * 2);
    expect(stalls).toEqual([]);
    expect(expireStalledRscNavigations()).toBe(false);
  });

  it("대상 아님(미리받기)·내 통화 중이면 원래 요청 그대로(signal 추가 안 함)", () => {
    const base = vi.fn(async () => new Response("ok")) as unknown as typeof fetch;
    const f = wrapFetchWithRscNavigationDeadline(base, deps());
    const pre = { headers: { rsc: "1", "next-router-prefetch": "1" } };
    void f("/philife", pre);
    liveCall = true;
    void f("/philife", nav);
    const calls = (base as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    expect(calls[0][1]).toBe(pre);
    expect(calls[1][1]).toBe(nav);
  });

  it("하단 탭 감시가 먼저 끝내면 진행 중 요청을 중단 — 관문 계측은 다시 하지 않는다(문서 이동 1회)", async () => {
    const f = wrapFetchWithRscNavigationDeadline(hangingFetch, deps());
    const settled = f("/stores", nav).catch((e: unknown) => e);
    vi.advanceTimersByTime(3_000);
    expect(expireStalledRscNavigations()).toBe(true);
    expect(((await settled) as DOMException).name).toBe("AbortError");
    vi.advanceTimersByTime(NAVIGATION_STALL_DEADLINE_MS);
    expect(stalls).toEqual([]);
    expect(expireStalledRscNavigations()).toBe(false);
  });
});

/**
 * 인터넷 없음 보류 — 설계 app-entry-reaudit-2026-12-04 설계 1.
 * 고치기 전: 실패가 그대로 Next 로 → Next 가 인터넷 없이 문서 이동(실기 2026-12-04 11:46 오류 화면).
 */
describe("인터넷 없음 보류", () => {
  let offline = true;
  let here = HERE;
  let listeners: (() => void)[] = [];
  const fire = () => {
    const ls = [...listeners];
    for (const l of ls) l();
  };
  const deps = () => ({
    deadlineMs: NAVIGATION_STALL_DEADLINE_MS,
    currentHref: () => here,
    hasLiveCall: () => false,
    onStall: () => void stallCount++,
    isOffline: () => offline,
    subscribeReconnect: (l: () => void) => {
      listeners.push(l);
      return () => {
        listeners = listeners.filter((x) => x !== l);
      };
    },
  });
  const failing = () => Promise.reject(new TypeError("Failed to fetch"));

  let stallCount = 0;
  beforeEach(() => {
    offline = true;
    here = HERE;
    stallCount = 0;
    listeners = [];
    __resetRscNavigationDeadlineForTest();
  });
  afterEach(() => __resetRscNavigationDeadlineForTest());

  it("인터넷 없음 실패 → Next 로 거부 안 감 · 연결 복귀 1번에 같은 요청 1번", async () => {
    const ok = new Response("ok");
    let n = 0;
    const base = vi.fn(() => (++n === 1 ? failing() : Promise.resolve(ok))) as unknown as typeof fetch;
    const f = wrapFetchWithRscNavigationDeadline(base, deps());
    let done: unknown = "pending";
    void f("/home?_rsc=1", nav).then(
      (r) => (done = r),
      (e) => (done = e)
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(done).toBe("pending");
    expect(hasRscNavigationHeldForConnectivity()).toBe(true);
    expect(base).toHaveBeenCalledTimes(1);
    offline = false;
    fire();
    await vi.waitFor(() => expect(done).toBe(ok));
    expect(base).toHaveBeenCalledTimes(2);
    expect(hasRscNavigationHeldForConnectivity()).toBe(false);
    expect(listeners).toHaveLength(0);
  });

  it("인터넷 있음 실패는 지금처럼 Next 로 거부", async () => {
    offline = false;
    const f = wrapFetchWithRscNavigationDeadline(vi.fn(failing) as unknown as typeof fetch, deps());
    await expect(f("/home", nav)).rejects.toThrow("Failed to fetch");
    expect(hasRscNavigationHeldForConnectivity()).toBe(false);
  });

  it("인터넷 있는데 8초 멈춤은 지금처럼 끊고 Next 로(보류 안 함)", async () => {
    offline = false;
    vi.useFakeTimers();
    try {
      const f = wrapFetchWithRscNavigationDeadline(
        ((_: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_r, reject) =>
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
          )) as unknown as typeof fetch,
        deps()
      );
      const settled = f("/home", nav).catch((e: unknown) => e);
      vi.advanceTimersByTime(NAVIGATION_STALL_DEADLINE_MS);
      expect(((await settled) as DOMException).name).toBe("AbortError");
      expect(hasRscNavigationHeldForConnectivity()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("보류 중 새 이동이 보류되면 앞 것은 다시 보내지 않음(최신 1개만)", async () => {
    const urls: string[] = [];
    const base = vi.fn((input: RequestInfo | URL) => {
      urls.push(String(input));
      return offline ? failing() : Promise.resolve(new Response("ok"));
    }) as unknown as typeof fetch;
    const f = wrapFetchWithRscNavigationDeadline(base, deps());
    void f("/home?_rsc=1", nav);
    await Promise.resolve();
    await Promise.resolve();
    void f("/philife?_rsc=1", nav);
    await Promise.resolve();
    await Promise.resolve();
    expect(listeners).toHaveLength(1);
    offline = false;
    fire();
    await vi.waitFor(() => expect(urls).toHaveLength(3));
    expect(urls[2]).toBe("/philife?_rsc=1");
  });

  it("미리받기된 이동(주소가 먼저 목표로 바뀜)도 다시 보낼 때 상한·보류 유지 — 독립 재감사 1", async () => {
    const inits: (RequestInit | undefined)[] = [];
    const base = vi.fn((_i: RequestInfo | URL, init?: RequestInit) => {
      inits.push(init);
      return failing();
    }) as unknown as typeof fetch;
    const f = wrapFetchWithRscNavigationDeadline(base, deps());
    void f("/home?_rsc=1", nav);
    await vi.waitFor(() => expect(hasRscNavigationHeldForConnectivity()).toBe(true));
    here = "https://samarket.vercel.app/home";
    fire();
    await vi.waitFor(() => expect(inits).toHaveLength(2));
    expect(inits[1]?.signal).toBeInstanceOf(AbortSignal);
    await vi.waitFor(() => expect(hasRscNavigationHeldForConnectivity()).toBe(true));
  });

  it("복귀 때 다른 화면에 가 있으면 다시 보내지 않음 — 독립 재감사 2", async () => {
    const base = vi.fn(failing) as unknown as typeof fetch;
    const f = wrapFetchWithRscNavigationDeadline(base, deps());
    void f("/home?_rsc=1", nav);
    await vi.waitFor(() => expect(hasRscNavigationHeldForConnectivity()).toBe(true));
    here = "https://samarket.vercel.app/mypage";
    offline = false;
    fire();
    await Promise.resolve();
    expect(base).toHaveBeenCalledTimes(1);
    expect(hasRscNavigationHeldForConnectivity()).toBe(false);
  });

  it("인터넷 없음에서 실패하지 않고 멈춘 요청 — 상한에서 계측 없이 보류 — 독립 재감사 4", async () => {
    vi.useFakeTimers();
    try {
      const base = vi.fn(
        (_i: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_r, reject) =>
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
          )
      ) as unknown as typeof fetch;
      const f = wrapFetchWithRscNavigationDeadline(base, deps());
      let done: unknown = "pending";
      void f("/home?_rsc=1", nav).then(
        (r) => (done = r),
        (e) => (done = e)
      );
      await vi.advanceTimersByTimeAsync(NAVIGATION_STALL_DEADLINE_MS);
      expect(done).toBe("pending");
      expect(stallCount).toBe(0);
      expect(hasRscNavigationHeldForConnectivity()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("보류 보완 — 재감사 10-4 (1단계)", () => {
    it("E2: 보류 뒤 새 이동이 시작되면 앞 보류 표시를 지운다(복귀 신호가 안 와도 감시가 막히지 않게)", async () => {
      let n = 0;
      const base = vi.fn(() => (++n === 1 ? failing() : Promise.resolve(new Response("ok")))) as unknown as typeof fetch;
      const f = wrapFetchWithRscNavigationDeadline(base, deps());
      void f("/home?_rsc=1", nav);
      await vi.waitFor(() => expect(hasRscNavigationHeldForConnectivity()).toBe(true));
      offline = false;
      await f("/philife?_rsc=1", nav);
      expect(hasRscNavigationHeldForConnectivity()).toBe(false);
      expect(hasInflightRscNavigation()).toBe(false);
      expect(listeners).toHaveLength(0);
    });

    it("E5: 보류 중인 이동도 「진행 중 이동」으로 센다", async () => {
      const f = wrapFetchWithRscNavigationDeadline(vi.fn(failing) as unknown as typeof fetch, deps());
      void f("/home?_rsc=1", nav);
      await vi.waitFor(() => expect(hasRscNavigationHeldForConnectivity()).toBe(true));
      expect(hasInflightRscNavigation()).toBe(true);
    });

    it("E2 상한: 60초 뒤 기기가 연결됨이면 1번 다시 보내고, 그 실패는 다시 보류하지 않고 Next 로", async () => {
      vi.useFakeTimers();
      try {
        let deviceOffline = true;
        const base = vi.fn(failing) as unknown as typeof fetch;
        const f = wrapFetchWithRscNavigationDeadline(base, {
          ...deps(),
          holdCapMs: 60_000,
          isDeviceOffline: () => deviceOffline,
        });
        let done: unknown = "pending";
        void f("/home?_rsc=1", nav).then(
          (r) => (done = r),
          (e) => (done = e)
        );
        await vi.advanceTimersByTimeAsync(0);
        expect(hasRscNavigationHeldForConnectivity()).toBe(true);
        // 확인 요청 결과로는 아직 「인터넷 없음」이지만 기기는 연결됨 — 복귀 신호는 오지 않음
        deviceOffline = false;
        await vi.advanceTimersByTimeAsync(60_000);
        expect(base).toHaveBeenCalledTimes(2);
        expect((done as Error).message).toBe("Failed to fetch");
        expect(hasRscNavigationHeldForConnectivity()).toBe(false);
        expect(hasInflightRscNavigation()).toBe(false);
        expect(listeners).toHaveLength(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("E2 상한: 60초 뒤에도 기기가 인터넷 없음이면 계속 기다리되 감시용 표시는 풀고, 복귀 신호에 다시 보낸다", async () => {
      vi.useFakeTimers();
      try {
        const ok = new Response("ok");
        let n = 0;
        const base = vi.fn(() => (++n === 1 ? failing() : Promise.resolve(ok))) as unknown as typeof fetch;
        const f = wrapFetchWithRscNavigationDeadline(base, { ...deps(), holdCapMs: 60_000, isDeviceOffline: () => true });
        let done: unknown = "pending";
        void f("/home?_rsc=1", nav).then(
          (r) => (done = r),
          (e) => (done = e)
        );
        await vi.advanceTimersByTimeAsync(60_000);
        expect(done).toBe("pending");
        expect(base).toHaveBeenCalledTimes(1);
        expect(hasRscNavigationHeldForConnectivity()).toBe(false);
        expect(hasInflightRscNavigation()).toBe(true);
        offline = false;
        fire();
        await vi.advanceTimersByTimeAsync(0);
        expect(done).toBe(ok);
        expect(base).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
