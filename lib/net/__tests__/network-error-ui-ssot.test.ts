import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const noteNotice = vi.fn();
vi.mock("@/lib/telemetry/entry-telemetry.client", () => ({
  noteEntryNetworkNotice: (...a: unknown[]) => noteNotice(...a),
  noteEntryUpdateReload: vi.fn(),
  noteEntryUpdateSkip: vi.fn(),
  noteEntryFailure: vi.fn(),
  noteNavigationStall: vi.fn(),
}));

import {
  NETWORK_HEALTH_RECHECK_PATH,
  NETWORK_HEALTH_TROUBLED_RECHECK_MAX,
  NETWORK_HEALTH_TROUBLED_RECHECK_MAX_TURNS,
  __resetNetworkHealthForTest,
  __setNetworkHealthNoticeClockForTest,
  evaluateAfterDibayTrouble,
  getNetworkHealthCause,
  getNetworkHealthState,
  installNetworkHealthObserver,
  isObservedDibayRequest,
  noteDibayRequestHealthy,
  recheckWhileTroubled,
  recheckWhileTroubledVisible,
  registerResumeWebVersionCheckPredicate,
  wrapFetchWithNetworkHealth,
} from "@/lib/net/network-health.client";
import {
  isWebVersionResumeCheckImminent,
  isWebVersionResumeCheckImminentOnReturn,
  resetWebVersionResumeCheckForTests,
  startWebVersionResumeCheck,
} from "@/lib/startup/web-version-resume.client";
import { decideCommunityFeedFailure } from "@/lib/community/community-feed-failure-policy";
import { sanitizeEntryTelemetryEvent } from "@/lib/telemetry/entry-telemetry-contract";

/**
 * 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §2 결함 1·3·8·9·10 — 실패 재현 후 통과.
 */
describe("결함 8 — 연결 확인 요청 도중 앱이 숨겨지면 판정을 버린다", () => {
  beforeEach(() => {
    __resetNetworkHealthForTest();
    vi.stubGlobal("navigator", { onLine: true });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("운영 기록과 같은 조건(숨김 453초 뒤 응답) — 예전엔 device_unstable 이 남았다, 이제 ok 유지", async () => {
    let clock = 0;
    let hidden = 0;
    let resolveProbe!: (r: Response) => void;
    const rawFetch = vi.fn(() => new Promise<Response>((r) => (resolveProbe = r))) as unknown as typeof fetch;
    const deps = {
      rawFetch,
      checkUrl: () => "https://captive.apple.com/hotspot-detect.html",
      now: () => clock,
      stallMs: 8000,
      hiddenSerial: () => hidden,
      isHidden: () => false,
    };
    const p = evaluateAfterDibayTrouble(deps);
    hidden += 1; // 잠금·앱 전환
    clock = 453_000;
    expect(await recheckWhileTroubled(deps)).toBe(false); // 화면 복귀 때 상태는 아직 ok
    resolveProbe(new Response(null, { status: 200 }));
    await p;
    expect(getNetworkHealthState()).toBe("ok");
  });

  it("숨김 없이 8초 넘게 걸린 확인 요청은 그대로 불안정 판정(판정 자체는 유지)", async () => {
    let clock = 0;
    const rawFetch = vi.fn(async () => {
      clock = 9_000;
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch;
    await evaluateAfterDibayTrouble({
      rawFetch,
      checkUrl: () => "https://captive.apple.com/hotspot-detect.html",
      now: () => clock,
      stallMs: 8000,
      hiddenSerial: () => 0,
      isHidden: () => false,
    });
    expect(getNetworkHealthState()).toBe("device_unstable");
  });
});

describe("결함 9 — 띠가 떠 있는 동안 화면이 보이면 다시 판정(8초 간격 최대 3번)", () => {
  beforeEach(() => {
    __resetNetworkHealthForTest();
    vi.stubGlobal("navigator", { onLine: true });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function makeTroubled() {
    let clock = 0;
    await evaluateAfterDibayTrouble({
      rawFetch: (async () => {
        clock = 9_000;
        return new Response(null, { status: 200 });
      }) as unknown as typeof fetch,
      checkUrl: () => "x",
      now: () => clock,
      stallMs: 8000,
    });
    expect(getNetworkHealthState()).toBe("device_unstable");
  }

  it("화면에 머무는 동안 연결이 돌아오면 첫 다시 판정에서 정상 — 예전엔 다른 요청이 올 때까지 남았다", async () => {
    await makeTroubled();
    const rawFetch = vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    const waits: number[] = [];
    await recheckWhileTroubledVisible(
      { rawFetch, now: () => 0, stallMs: 8000, isHidden: () => false },
      async (ms) => {
        waits.push(ms);
      }
    );
    expect(waits).toEqual([8000]);
    expect(getNetworkHealthState()).toBe("ok");
    expect(getNetworkHealthCause()).toBe("recheck");
  });

  it("계속 실패하면 3번에서 멈춘다(무한 요청 없음)", async () => {
    await makeTroubled();
    const rawFetch = vi.fn(async () => {
      throw new TypeError("Load failed");
    }) as unknown as typeof fetch;
    await recheckWhileTroubledVisible({ rawFetch, now: () => 0, stallMs: 8000, isHidden: () => false }, async () => {});
    expect(rawFetch).toHaveBeenCalledTimes(NETWORK_HEALTH_TROUBLED_RECHECK_MAX);
    expect(getNetworkHealthState()).toBe("device_unstable");
  });

  it("기기 끊김이 이어지면 요청 0건 · 차례 상한에서 멈춘다(타이머가 끝없이 돌지 않음)", async () => {
    await makeTroubled();
    vi.stubGlobal("navigator", { onLine: false });
    const rawFetch = vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    let turns = 0;
    await recheckWhileTroubledVisible({ rawFetch, now: () => 0, stallMs: 8000, isHidden: () => false }, async () => {
      turns += 1;
      if (turns > 50) throw new Error("runaway");
    });
    expect(rawFetch).not.toHaveBeenCalled();
    expect(turns).toBe(NETWORK_HEALTH_TROUBLED_RECHECK_MAX_TURNS);
  });

  it("화면이 숨겨지면 보내지 않는다", async () => {
    await makeTroubled();
    const rawFetch = vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    await recheckWhileTroubledVisible({ rawFetch, now: () => 0, stallMs: 8000, isHidden: () => true }, async () => {});
    expect(rawFetch).not.toHaveBeenCalled();
  });

  it("정상 상태에서는 보내지 않는다(평상시 0건)", async () => {
    const rawFetch = vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    await recheckWhileTroubledVisible({ rawFetch, now: () => 0, stallMs: 8000, isHidden: () => false }, async () => {});
    expect(rawFetch).not.toHaveBeenCalled();
  });
});

describe("결함 1·3 — 라운지 피드 실패 규칙", () => {
  it("글이 보이는 동안 첫 쪽 다시 받기 실패: 상자·실패 화면 없음 · 무한 스크롤 유지 · 네트워크면 연결·앱 복귀 때 1회", () => {
    expect(decideCommunityFeedFailure({ append: false, rowsVisible: true, kind: "network" })).toEqual({
      showFailureScreen: false,
      failureReason: "auto",
      stopLoadMore: false,
      markLoadMoreFailed: false,
      retryFirstPageOn: ["resume", "reconnect"],
    });
  });

  it("글이 보이는 동안 첫 쪽 서버 오류: 앱 복귀 때만 1회(§7-5) · 권한 오류는 등록 안 함", () => {
    expect(decideCommunityFeedFailure({ append: false, rowsVisible: true, kind: "server" }).retryFirstPageOn).toEqual([
      "resume",
    ]);
    expect(decideCommunityFeedFailure({ append: false, rowsVisible: true, kind: "forbidden" }).retryFirstPageOn).toBeNull();
  });

  it("글이 없을 때 실패: 단일 실패 화면 + 무한 스크롤 끔 · 403 은 권한 화면(§7-3)", () => {
    expect(decideCommunityFeedFailure({ append: false, rowsVisible: false, kind: "network" })).toEqual({
      showFailureScreen: true,
      failureReason: "auto",
      stopLoadMore: true,
      markLoadMoreFailed: false,
      retryFirstPageOn: ["resume", "reconnect"],
    });
    expect(decideCommunityFeedFailure({ append: false, rowsVisible: false, kind: "forbidden" })).toMatchObject({
      showFailureScreen: true,
      failureReason: "forbidden",
    });
    expect(decideCommunityFeedFailure({ append: false, rowsVisible: false, kind: "server" }).failureReason).toBe("auto");
  });

  it("다음 쪽 실패(원인 무관): 「끝」으로 만들지 않고(hasMore 유지) 다음 쪽 실패 표시만 켬(§7-1)", () => {
    for (const kind of ["network", "server", "forbidden"] as const) {
      expect(decideCommunityFeedFailure({ append: true, rowsVisible: true, kind })).toMatchObject({
        showFailureScreen: false,
        stopLoadMore: false,
        markLoadMoreFailed: true,
        retryFirstPageOn: null,
      });
    }
  });
});

/** 확인 요청 성공 8초 안 → dibay_unreachable */
async function makeDibayUnreachable() {
  await evaluateAfterDibayTrouble({
    rawFetch: (async () => new Response(null, { status: 200 })) as unknown as typeof fetch,
    checkUrl: () => "x",
    now: () => 0,
    stallMs: 8000,
  });
  expect(getNetworkHealthState()).toBe("dibay_unreachable");
}

/** 확인 요청 9초 → device_unstable */
async function makeDeviceUnstable() {
  let clock = 0;
  await evaluateAfterDibayTrouble({
    rawFetch: (async () => {
      clock = 9_000;
      return new Response(null, { status: 200 });
    }) as unknown as typeof fetch,
    checkUrl: () => "x",
    now: () => clock,
    stallMs: 8000,
  });
  expect(getNetworkHealthState()).toBe("device_unstable");
}

/** 설치된 관찰기용 가짜 window·document */
function fakeEnv(opts: { pathname?: string; fetch: ReturnType<typeof vi.fn> }) {
  const winListeners = new Map<string, Array<() => void>>();
  const docListeners = new Map<string, Array<() => void>>();
  const restored: string[] = [];
  const doc = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (t: string, fn: () => void) => docListeners.set(t, [...(docListeners.get(t) ?? []), fn]),
  };
  const win = {
    fetch: opts.fetch,
    location: { origin: "https://samarket.vercel.app", pathname: opts.pathname ?? "/home" },
    addEventListener: (t: string, fn: () => void) => winListeners.set(t, [...(winListeners.get(t) ?? []), fn]),
    dispatchEvent: (e: Event) => {
      restored.push((e as CustomEvent<{ source: string }>).detail?.source ?? e.type);
      return true;
    },
  };
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  return {
    restored,
    fireWin: (t: string) => (winListeners.get(t) ?? []).forEach((f) => f()),
    setVisibility: (v: DocumentVisibilityState) => {
      doc.visibilityState = v;
      (docListeners.get("visibilitychange") ?? []).forEach((f) => f());
    },
  };
}

describe("감사 2차 §7-7 — DIBAY 서버 상태는 실제 DIBAY 요청 성공·online 확인으로만 풀린다", () => {
  beforeEach(() => {
    __resetNetworkHealthForTest();
    noteNotice.mockClear();
    vi.stubGlobal("navigator", { onLine: true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const ENV = { pageOrigin: "https://samarket.vercel.app", supabaseOrigin: null };
  const wrap = (inner: typeof fetch) =>
    wrapFetchWithNetworkHealth(inner, {
      rawFetch: inner,
      checkUrl: () => "x",
      now: () => 0,
      stallMs: 8000,
      isObserved: isObservedDibayRequest,
      env: () => ENV,
    });

  it("web-version 성공(관찰)은 dibay_unreachable 을 풀지 않는다 · 실제 DIBAY 요청 성공은 푼다", async () => {
    await makeDibayUnreachable();
    const f = wrap((async () => new Response("{}", { status: 200 })) as unknown as typeof fetch);
    await f(NETWORK_HEALTH_RECHECK_PATH, { cache: "no-store" });
    await Promise.resolve();
    expect(getNetworkHealthState()).toBe("dibay_unreachable");
    await f("/api/posts?x=1");
    await Promise.resolve();
    expect(getNetworkHealthState()).toBe("ok");
    expect(getNetworkHealthCause()).toBe("request");
  });

  it("web-version 성공(관찰)은 휴대폰 문제 상태는 푼다(새 배포 확인이 다시 판정을 대신할 수 있게 · §7-11)", async () => {
    await makeDeviceUnstable();
    const f = wrap((async () => new Response("{}", { status: 200 })) as unknown as typeof fetch);
    await f(NETWORK_HEALTH_RECHECK_PATH, { cache: "no-store" });
    await Promise.resolve();
    expect(getNetworkHealthState()).toBe("ok");
  });

  it("dibay_unreachable 동안 보임·다시 판정 반복은 요청 0건 · 거짓 health_ok 없음", async () => {
    const env = fakeEnv({ fetch: vi.fn(async () => new Response("{}", { status: 200 })) });
    await makeDibayUnreachable();
    const rawFetch = vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    expect(await recheckWhileTroubled({ rawFetch, now: () => 0, stallMs: 8000 })).toBe(false);
    const waits: number[] = [];
    await recheckWhileTroubledVisible({ rawFetch, now: () => 0, stallMs: 8000, isHidden: () => false }, async (ms) => {
      waits.push(ms);
    });
    expect(rawFetch).not.toHaveBeenCalled();
    expect(waits).toEqual([]);
    expect(getNetworkHealthState()).toBe("dibay_unreachable");
    expect(env.restored).not.toContain("health_ok");
  });

  it("설치된 관찰기: dibay_unreachable 에서 보임을 반복해도 web-version 요청·health_ok 0건(예전엔 8~16초마다)", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    const env = fakeEnv({ fetch: fetchMock });
    installNetworkHealthObserver();
    await makeDibayUnreachable();
    for (let i = 0; i < 3; i += 1) {
      env.setVisibility("hidden");
      env.setVisibility("visible");
      await vi.advanceTimersByTimeAsync(40_000);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getNetworkHealthState()).toBe("dibay_unreachable");
    expect(env.restored).toEqual([]);
  });

  it("dibay_unreachable 에서도 기기 online 확인은 보내고 성공하면 풀린다", async () => {
    await makeDibayUnreachable();
    const rawFetch = vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    expect(await recheckWhileTroubled({ rawFetch, now: () => 0, stallMs: 8000 }, { afterOnline: true })).toBe(true);
    expect(getNetworkHealthState()).toBe("ok");
  });
});

describe("감사 2차 §7-11 — 다시 보임 때 새 배포 확인이 돌면 즉시 다시 판정 생략(web-version 2건 방지)", () => {
  beforeEach(() => {
    __resetNetworkHealthForTest();
    vi.stubGlobal("navigator", { onLine: true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("새 배포 확인 차례면 판정 쪽 web-version 0건 · 아니면 1건", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}", { status: 200 }));
    const env = fakeEnv({ fetch: fetchMock });
    installNetworkHealthObserver();
    await makeDeviceUnstable();
    let imminent = true;
    registerResumeWebVersionCheckPredicate(() => imminent);
    env.setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(70_000);
    env.setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).not.toHaveBeenCalled();
    imminent = false;
    env.setVisibility("hidden");
    env.setVisibility("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe(NETWORK_HEALTH_RECHECK_PATH);
  });

  it("새 배포 확인 조건 판정 — 숨김 1분 미만·sha 없음이면 아님, 1분 이상이면 차례", () => {
    const d = { now: () => 1_000_000, localSha: () => "abc1234" };
    expect(isWebVersionResumeCheckImminent(59_000, d)).toBe(false);
    expect(isWebVersionResumeCheckImminent(60_000, d)).toBe(true);
    expect(isWebVersionResumeCheckImminent(60_000, { ...d, localSha: () => null })).toBe(false);
  });

  it("재감사 결함 9 — 숨김 시간은 새 배포 확인 모듈의 자기 숨김 기록으로 잰다(pagehide 등 다른 기준과 어긋나지 않게)", () => {
    resetWebVersionResumeCheckForTests();
    const env = fakeEnv({ fetch: vi.fn(async () => new Response("{}", { status: 200 })) });
    let clock = 1_000_000;
    const deps = {
      now: () => clock,
      localSha: () => "abc1234",
      fetchRemoteSha: async () => "abc1234",
      readState: () => ({}),
      reload: () => undefined,
    } as unknown as Parameters<typeof startWebVersionResumeCheck>[0];
    startWebVersionResumeCheck(deps);
    // 보임 상태: 숨김 기록 없음 → 차례 아님
    expect(isWebVersionResumeCheckImminentOnReturn(deps)).toBe(false);
    env.setVisibility("hidden");
    clock += 30_000;
    expect(isWebVersionResumeCheckImminentOnReturn(deps)).toBe(false); // 1분 미만
    clock += 40_000;
    expect(isWebVersionResumeCheckImminentOnReturn(deps)).toBe(true); // 70초
    env.setVisibility("visible"); // 이 모듈이 보임을 처리 → 확인 시작(보내는 중)
    expect(isWebVersionResumeCheckImminentOnReturn(deps)).toBe(true);
    resetWebVersionResumeCheckForTests();
  });
});

describe("감사 2차 §7-12·13 — online 확인 뒤 이어 붙임 · 통화 화면 제외", () => {
  beforeEach(() => {
    __resetNetworkHealthForTest();
    vi.stubGlobal("navigator", { onLine: true });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("online 확인 3번이 모두 실패해 휴대폰 문제가 남으면 보이는 동안 다시 판정 반복을 이어 붙인다", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Load failed");
    });
    const env = fakeEnv({ fetch: fetchMock });
    installNetworkHealthObserver();
    await makeDeviceUnstable();
    await vi.advanceTimersByTimeAsync(40_000); // 상태 전환으로 시작된 반복을 다 씀
    fetchMock.mockClear();
    env.fireWin("online");
    await vi.advanceTimersByTimeAsync(7_000); // 1·2·4초
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(fetchMock).toHaveBeenCalledTimes(4); // 이어 붙인 반복 첫 차례
    fetchMock.mockImplementation(async () => new Response("{}", { status: 200 }) as never);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(getNetworkHealthState()).toBe("ok");
  });

  it("통화 화면에서는 다시 판정 반복을 돌리지 않는다 · 일반 화면은 8초 뒤 1건", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Load failed");
    });
    fakeEnv({ fetch: fetchMock, pathname: "/community-messenger/calls/abc" });
    installNetworkHealthObserver();
    await makeDeviceUnstable();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(fetchMock).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
    __resetNetworkHealthForTest();
    vi.stubGlobal("navigator", { onLine: true });
    const fetch2 = vi.fn(async () => {
      throw new TypeError("Load failed");
    });
    fakeEnv({ fetch: fetch2, pathname: "/home" });
    installNetworkHealthObserver();
    await makeDeviceUnstable();
    await vi.advanceTimersByTimeAsync(8_000);
    expect(fetch2).toHaveBeenCalledTimes(1);
  });
});

describe("감사 2차 §7-14 — net_notice 는 판정 한 곳에서 · 끊긴 동안은 모았다가 복귀 때 1건", () => {
  let clock = 0;
  beforeEach(() => {
    __resetNetworkHealthForTest();
    noteNotice.mockClear();
    clock = 1_000;
    __setNetworkHealthNoticeClockForTest(() => clock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("기기 끊김 동안은 보내지 않고, 정상 복귀 때 문제 상태·원인·지속 시간 1건", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    await evaluateAfterDibayTrouble({ rawFetch: vi.fn() as unknown as typeof fetch, checkUrl: () => "x", now: () => 0, stallMs: 8000 });
    expect(getNetworkHealthState()).toBe("device_offline");
    expect(noteNotice).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", { onLine: true });
    clock = 43_000;
    noteDibayRequestHealthy("online");
    expect(noteNotice).toHaveBeenCalledTimes(1);
    expect(noteNotice).toHaveBeenCalledWith("device_offline", "device", 42_000);
  });

  it("인터넷이 있는 문제(불안정)도 시작 때는 0건 · 복귀 때 지속 시간 1건", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    await makeDeviceUnstable();
    expect(noteNotice).not.toHaveBeenCalled();
    clock = 6_000;
    noteDibayRequestHealthy();
    expect(noteNotice).toHaveBeenCalledTimes(1);
    expect(noteNotice).toHaveBeenLastCalledWith("device_unstable", "network", 5_000);
  });

  it("구간 안에서 상태가 바뀌어도(불안정 → 끊김 → 정상) 마지막 문제 상태로 1건", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    await makeDeviceUnstable();
    vi.stubGlobal("navigator", { onLine: false });
    clock = 3_000;
    await evaluateAfterDibayTrouble({ rawFetch: vi.fn() as unknown as typeof fetch, checkUrl: () => "x", now: () => 0, stallMs: 8000 });
    expect(getNetworkHealthState()).toBe("device_offline");
    expect(noteNotice).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", { onLine: true });
    clock = 11_000;
    noteDibayRequestHealthy("online");
    expect(noteNotice).toHaveBeenCalledTimes(1);
    expect(noteNotice).toHaveBeenCalledWith("device_offline", "device", 10_000);
  });

  it("문제 상태로 끝나면(복귀 없음) 0건", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    await makeDibayUnreachable();
    expect(noteNotice).not.toHaveBeenCalled();
  });
});

describe("결함 10 — 띠 상태 진입 기록(net_notice)", () => {
  const base = { v: 1, run: "r1", seq: 1, kind: "resume", platform: "ios", ageMs: 10 };
  it("net_notice 는 상태·원인만 통과", () => {
    const e = sanitizeEntryTelemetryEvent({ ...base, ev: "net_notice", netState: "device_unstable", netCause: "stall" });
    expect(e?.netState).toBe("device_unstable");
    expect(e?.netCause).toBe("stall");
  });
  it("다른 이벤트·모르는 값은 null", () => {
    expect(sanitizeEntryTelemetryEvent({ ...base, ev: "resume", netState: "device_unstable" })?.netState).toBeNull();
    expect(sanitizeEntryTelemetryEvent({ ...base, ev: "net_notice", netState: "hacked", netCause: "x" })?.netState).toBeNull();
  });
});
