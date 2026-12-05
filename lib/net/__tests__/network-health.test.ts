import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyRequestFailure } from "@/lib/net/classify-request-failure";
import {
  __resetNetworkHealthForTest,
  evaluateAfterDibayTrouble,
  getNetworkHealthState,
  isObservedDibayRequest,
  networkFailureMessageKey,
  noteDibayRequestHealthy,
  readNativeInternetSignal,
  recheckWhileTroubled,
  verifyAfterOnline,
  NETWORK_HEALTH_RECHECK_PATH,
  resolveConnectivityCheckUrl,
  wrapFetchWithNetworkHealth,
  type NetworkHealthDeps,
} from "@/lib/net/network-health.client";

const ENV = { pageOrigin: "https://samarket.vercel.app", supabaseOrigin: "https://abc.supabase.co" };

function setOnline(v: boolean) {
  Object.defineProperty(globalThis.navigator, "onLine", { configurable: true, get: () => v });
}

function deps(probe: () => Promise<unknown>, clock: { t: number }): NetworkHealthDeps {
  return {
    rawFetch: vi.fn(() => probe()) as unknown as typeof fetch,
    checkUrl: () => "https://www.gstatic.com/generate_204",
    now: () => clock.t,
    stallMs: 8000,
  };
}

beforeEach(() => {
  __resetNetworkHealthForTest();
  setOnline(true);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("classifyRequestFailure — 그 실패의 값으로만", () => {
  it("TypeError = network · 5xx·깨진 JSON = server · 4xx = client · 취소 = aborted · 시간 초과 = timeout", () => {
    expect(classifyRequestFailure(new TypeError("Failed to fetch"))).toBe("network");
    expect(classifyRequestFailure({ status: 503 })).toBe("server");
    expect(classifyRequestFailure(new SyntaxError("Unexpected token"))).toBe("server");
    expect(classifyRequestFailure({ status: 404 })).toBe("client");
    expect(classifyRequestFailure(new DOMException("x", "AbortError"))).toBe("aborted");
    expect(classifyRequestFailure(new DOMException("x", "TimeoutError"))).toBe("timeout");
  });
});

describe("판정 — 기기 vs DIBAY", () => {
  it("기기 offline → 확인 요청 없이 device_offline", async () => {
    setOnline(false);
    const clock = { t: 0 };
    const d = deps(() => Promise.resolve({}), clock);
    await evaluateAfterDibayTrouble(d);
    expect(getNetworkHealthState()).toBe("device_offline");
    expect(d.rawFetch).not.toHaveBeenCalled();
  });
  it("확인 요청도 응답 없이 실패 → device_offline (와이파이만 붙고 인터넷 없음)", async () => {
    await evaluateAfterDibayTrouble(deps(() => Promise.reject(new TypeError("Failed to fetch")), { t: 0 }));
    expect(getNetworkHealthState()).toBe("device_offline");
  });
  it("확인 요청이 8초 안에 성공 → dibay_unreachable (휴대폰 탓 아님)", async () => {
    await evaluateAfterDibayTrouble(deps(() => Promise.resolve({}), { t: 0 }));
    expect(getNetworkHealthState()).toBe("dibay_unreachable");
  });
  it("확인 요청이 8초 넘게 걸림 → device_unstable", async () => {
    const clock = { t: 0 };
    await evaluateAfterDibayTrouble(
      deps(async () => {
        clock.t = 9000;
        return {};
      }, clock)
    );
    expect(getNetworkHealthState()).toBe("device_unstable");
  });
  it("확인 요청은 사건당 1번 — DIBAY 요청이 성공해야 다시 보낸다 · 성공하면 ok", async () => {
    const d = deps(() => Promise.resolve({}), { t: 0 });
    await evaluateAfterDibayTrouble(d);
    await evaluateAfterDibayTrouble(d);
    expect(d.rawFetch).toHaveBeenCalledTimes(1);
    noteDibayRequestHealthy();
    expect(getNetworkHealthState()).toBe("ok");
    await evaluateAfterDibayTrouble(d);
    expect(d.rawFetch).toHaveBeenCalledTimes(2);
  });
});

describe("관찰 — 요청·응답 무변경", () => {
  it("대상: 같은 출처 /api · Supabase REST / 제외: 통화·RSC·미리받기·외부", () => {
    expect(isObservedDibayRequest("/api/posts", undefined, ENV)).toBe(true);
    expect(isObservedDibayRequest("https://abc.supabase.co/rest/v1/posts", undefined, ENV)).toBe(true);
    expect(isObservedDibayRequest("/api/community-messenger/calls/abc", undefined, ENV)).toBe(false);
    // 원래 오래 걸리는 번역 요청(운영 실측 18.1초)은 멈춤으로 보지 않는다 — 다른 글 API 는 그대로 관찰
    expect(isObservedDibayRequest("/api/post-translations", { method: "POST" }, ENV)).toBe(false);
    expect(isObservedDibayRequest("https://samarket.vercel.app/api/post-translations", undefined, { ...ENV, pageOrigin: "https://samarket.vercel.app" })).toBe(false);
    expect(isObservedDibayRequest("/api/posts/abc", undefined, ENV)).toBe(true);
    expect(isObservedDibayRequest("/market", { headers: { rsc: "1" } }, ENV)).toBe(false);
    expect(isObservedDibayRequest("/api/x", { headers: { "next-router-prefetch": "1" } }, ENV)).toBe(false);
    expect(isObservedDibayRequest("https://example.com/api/x", undefined, ENV)).toBe(false);
  });
  it("같은 promise 를 그대로 돌려주고, 실패하면 판정을 돌린다", async () => {
    const failing = Promise.reject(new TypeError("Failed to fetch"));
    failing.catch(() => undefined);
    const inner = vi.fn(() => failing) as unknown as typeof fetch;
    const probe = vi.fn(() => Promise.resolve({}));
    const wrapped = wrapFetchWithNetworkHealth(inner, {
      ...deps(probe, { t: 0 }),
      rawFetch: probe as unknown as typeof fetch,
      isObserved: isObservedDibayRequest,
      env: () => ENV,
    });
    const got = wrapped("/api/posts");
    expect(got).toBe(failing);
    await expect(got).rejects.toBeInstanceOf(TypeError);
    await vi.waitFor(() => expect(getNetworkHealthState()).toBe("dibay_unreachable"));
  });
  it("8초 넘게 응답이 없으면 판정 · 성공(8초 안)이면 ok", async () => {
    vi.useFakeTimers();
    let resolve!: (r: Response) => void;
    const pending = new Promise<Response>((r) => (resolve = r));
    const probe = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
    const clock = { t: 0 };
    const wrapped = wrapFetchWithNetworkHealth((() => pending) as unknown as typeof fetch, {
      ...deps(probe, clock),
      rawFetch: probe as unknown as typeof fetch,
      isObserved: isObservedDibayRequest,
      env: () => ENV,
    });
    void wrapped("/api/slow");
    await vi.advanceTimersByTimeAsync(8000);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(getNetworkHealthState()).toBe("device_offline");
    const ok = wrapFetchWithNetworkHealth((() => Promise.resolve(new Response(null, { status: 200 }))) as unknown as typeof fetch, {
      ...deps(probe, clock),
      isObserved: isObservedDibayRequest,
      env: () => ENV,
    });
    await ok("/api/fast");
    await vi.advanceTimersByTimeAsync(0);
    expect(getNetworkHealthState()).toBe("ok");
    resolve(new Response(null, { status: 200 }));
  });
});

describe("화면 문구 키", () => {
  it("5xx = DIBAY 오류 · 기기 끊김 = 휴대폰 문구 · 아직 모름 = 기존 공통 문구", async () => {
    expect(networkFailureMessageKey({ status: 502 })).toBe("net_dibay_error");
    expect(networkFailureMessageKey(new TypeError("Failed to fetch"))).toBe("common_network_error");
    await evaluateAfterDibayTrouble(deps(() => Promise.resolve({}), { t: 0 }));
    expect(networkFailureMessageKey(new TypeError("Failed to fetch"))).toBe("net_dibay_unreachable");
    setOnline(false);
    expect(networkFailureMessageKey(new TypeError("Failed to fetch"))).toBe("net_device_offline");
  });
  it("확인 주소: iPhone = Apple · 그 밖 = Google (둘 다 HTTPS)", () => {
    expect(resolveConnectivityCheckUrl({ platform: "ios", userAgent: "" })).toBe("https://captive.apple.com/hotspot-detect.html");
    expect(resolveConnectivityCheckUrl({ platform: "android", userAgent: "Android" })).toBe("https://www.gstatic.com/generate_204");
  });
});

describe("네이티브 기기 인터넷 값 (P3)", () => {
  it("Android 브리지 0/1 · iOS 값 0 · 구 바이너리 = 모름", () => {
    expect(readNativeInternetSignal({ DibayBootBridge: { internetValidated: () => "0" } })).toBe("offline");
    expect(readNativeInternetSignal({ DibayBootBridge: { internetValidated: () => "1" } })).toBe("validated");
    expect(readNativeInternetSignal({ __dibayNativeInternet: "0" })).toBe("offline");
    expect(readNativeInternetSignal({ __dibayNativeInternet: "" })).toBeNull();
    expect(readNativeInternetSignal({ DibayBootBridge: { dismissSplash: () => undefined } })).toBeNull();
  });
  it("네이티브가 「인터넷 없음」이면 확인 요청 없이 device_offline", async () => {
    const g = globalThis as unknown as { window?: unknown };
    const had = "window" in g;
    const prev = g.window;
    g.window = { __dibayNativeInternet: "0" };
    const d = deps(() => Promise.resolve({}), { t: 0 });
    await evaluateAfterDibayTrouble(d);
    expect(getNetworkHealthState()).toBe("device_offline");
    expect(d.rawFetch).not.toHaveBeenCalled();
    if (had) g.window = prev;
    else delete g.window;
  });
});

describe("고착 해소 — 잠든 시간은 멈춤이 아니다 (설계 resume-network-recovery-2026-12-03 §5-2 D2 · 감사 §1-2 재현)", () => {
  function sleepDeps(probe: ReturnType<typeof vi.fn>, clock: { t: number }, serial: { n: number }) {
    return {
      rawFetch: probe as unknown as typeof fetch,
      checkUrl: () => "https://www.gstatic.com/generate_204",
      now: () => clock.t,
      stallMs: 8000,
      hiddenSerial: () => serial.n,
      isHidden: () => false,
      isObserved: isObservedDibayRequest,
      env: () => ENV,
    };
  }
  it("요청 도중 기기가 잠들었다 깨면(숨김→보임) 확인 요청 없이 정상 유지 · 늦은 성공은 정상", async () => {
    vi.useFakeTimers();
    const clock = { t: 0 };
    const serial = { n: 0 };
    let resolveDibay!: (r: Response) => void;
    const inner = vi.fn(() => new Promise<Response>((r) => (resolveDibay = r))) as unknown as typeof fetch;
    const probe = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    const f = wrapFetchWithNetworkHealth(inner, sleepDeps(probe, clock, serial));
    void f("https://samarket.vercel.app/api/community-messenger/home-sync");
    serial.n += 1; // 문서 숨김(기기 잠듦)
    clock.t = 60 * 60 * 1000; // 1시간 뒤 깨어남
    await vi.advanceTimersByTimeAsync(8000);
    expect(probe).not.toHaveBeenCalled();
    expect(getNetworkHealthState()).toBe("ok");
    resolveDibay(new Response("{}", { status: 200 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(getNetworkHealthState()).toBe("ok");
  });
  it("숨김 없이 8초 멈춤은 예전대로 판정한다(정상 판정 유지)", async () => {
    vi.useFakeTimers();
    const clock = { t: 0 };
    const serial = { n: 0 };
    const inner = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const probe = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    const f = wrapFetchWithNetworkHealth(inner, sleepDeps(probe, clock, serial));
    void f("/api/posts");
    await vi.advanceTimersByTimeAsync(8000);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(getNetworkHealthState()).toBe("dibay_unreachable");
  });
  it("문제 상태에서 늦은 성공이라도 그 요청이 숨김을 거쳤으면 정상으로 돌아온다", async () => {
    vi.useFakeTimers();
    await evaluateAfterDibayTrouble(deps(() => Promise.resolve({}), { t: 0 }));
    expect(getNetworkHealthState()).toBe("dibay_unreachable");
    const clock = { t: 0 };
    const serial = { n: 0 };
    let resolveDibay!: (r: Response) => void;
    const inner = vi.fn(() => new Promise<Response>((r) => (resolveDibay = r))) as unknown as typeof fetch;
    const f = wrapFetchWithNetworkHealth(inner, sleepDeps(vi.fn(), clock, serial));
    void f("/api/posts");
    serial.n += 1;
    clock.t = 20_000;
    resolveDibay(new Response("{}", { status: 200 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(getNetworkHealthState()).toBe("ok");
  });
});

describe("문제 상태 다시 판정 (D2 ②)", () => {
  it("띠가 없으면(ok) 요청 0건", async () => {
    const rawFetch = vi.fn();
    await recheckWhileTroubled({ rawFetch: rawFetch as unknown as typeof fetch, now: () => 0, stallMs: 8000 });
    expect(rawFetch).not.toHaveBeenCalled();
  });
  it("감사 2차 §7-7: dibay_unreachable 에서는 DB 안 쓰는 확인 요청을 보내지 않고 상태 유지", async () => {
    await evaluateAfterDibayTrouble(deps(() => Promise.resolve({}), { t: 0 }));
    const rawFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await recheckWhileTroubled({ rawFetch: rawFetch as unknown as typeof fetch, now: () => 0, stallMs: 8000 })).toBe(false);
    expect(rawFetch).not.toHaveBeenCalled();
    expect(getNetworkHealthState()).toBe("dibay_unreachable");
  });
  it("device_unstable 에서 DIBAY 확인 요청이 8초 안 성공 → ok", async () => {
    const clock = { t: 0 };
    await evaluateAfterDibayTrouble(
      deps(async () => {
        clock.t = 9_000;
        return {};
      }, clock)
    );
    expect(getNetworkHealthState()).toBe("device_unstable");
    const rawFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    await recheckWhileTroubled({ rawFetch: rawFetch as unknown as typeof fetch, now: () => 0, stallMs: 8000 });
    expect(rawFetch).toHaveBeenCalledWith(NETWORK_HEALTH_RECHECK_PATH, expect.objectContaining({ cache: "no-store" }));
    expect(getNetworkHealthState()).toBe("ok");
  });
  it("다시 판정이 실패하면 상태 유지", async () => {
    await evaluateAfterDibayTrouble(deps(() => Promise.resolve({}), { t: 0 }));
    const rawFetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await recheckWhileTroubled({ rawFetch: rawFetch as unknown as typeof fetch, now: () => 0, stallMs: 8000 });
    expect(getNetworkHealthState()).toBe("dibay_unreachable");
  });
});

describe("연결 복귀 신호 (D2 ③)", () => {
  it("문제 → 정상으로 바뀔 때만 dibay:connectivity-restored 1번", async () => {
    const seen: string[] = [];
    const fakeWin = {
      dispatchEvent: (e: Event) => {
        seen.push((e as CustomEvent<{ source: string }>).detail.source);
        return true;
      },
    };
    vi.stubGlobal("window", fakeWin);
    try {
      noteDibayRequestHealthy(); // ok → ok : 신호 없음
      expect(seen).toEqual([]);
      await evaluateAfterDibayTrouble(deps(() => Promise.resolve({}), { t: 0 }));
      noteDibayRequestHealthy();
      expect(seen).toEqual(["health_ok"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("재감사 F5 — 기기 online 은 확인 요청 성공 뒤에만 정상", () => {
  it("device_offline 에서 online → 1초 뒤 확인 실패 · 2초 뒤 성공 → ok (3번째는 안 보냄)", async () => {
    setOnline(false);
    await evaluateAfterDibayTrouble(deps(() => Promise.resolve({}), { t: 0 }));
    expect(getNetworkHealthState()).toBe("device_offline");
    setOnline(true);
    const waits: number[] = [];
    const rawFetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    await verifyAfterOnline({ rawFetch: rawFetch as unknown as typeof fetch, now: () => 0, stallMs: 8000 }, async (ms) => {
      waits.push(ms);
    });
    expect(waits).toEqual([1000, 2000]);
    expect(rawFetch).toHaveBeenCalledTimes(2);
    expect(getNetworkHealthState()).toBe("ok");
  });
  it("확인이 3번 모두 실패하면 상태 유지(상한 3번)", async () => {
    setOnline(false);
    await evaluateAfterDibayTrouble(deps(() => Promise.resolve({}), { t: 0 }));
    setOnline(true);
    const rawFetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    await verifyAfterOnline({ rawFetch: rawFetch as unknown as typeof fetch, now: () => 0, stallMs: 8000 }, async () => {});
    expect(rawFetch).toHaveBeenCalledTimes(3);
    expect(getNetworkHealthState()).toBe("device_offline");
  });
  it("device_offline 이라도 기기가 연결됨이면 보임 재판정을 보낸다 · 기기가 끊김이면 0건", async () => {
    setOnline(false);
    await evaluateAfterDibayTrouble(deps(() => Promise.resolve({}), { t: 0 }));
    const rawFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    await recheckWhileTroubled({ rawFetch: rawFetch as unknown as typeof fetch, now: () => 0, stallMs: 8000 });
    expect(rawFetch).not.toHaveBeenCalled();
    setOnline(true);
    await recheckWhileTroubled({ rawFetch: rawFetch as unknown as typeof fetch, now: () => 0, stallMs: 8000 });
    expect(rawFetch).toHaveBeenCalledTimes(1);
    expect(getNetworkHealthState()).toBe("ok");
  });
  it("정상 상태에서 online 확인 성공 → online_verified 신호", async () => {
    const seen: string[] = [];
    vi.stubGlobal("window", {
      dispatchEvent: (e: Event) => {
        seen.push((e as CustomEvent<{ source: string }>).detail.source);
        return true;
      },
    });
    try {
      const rawFetch = vi.fn(async () => new Response("{}", { status: 200 }));
      await verifyAfterOnline({ rawFetch: rawFetch as unknown as typeof fetch, now: () => 0, stallMs: 8000 }, async () => {});
      expect(seen).toEqual(["online_verified"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("재감사 N2 — Android 인터넷 확인 지연 동안 못 보낸 차례는 세지 않는다", () => {
  it("기기가 처음 3차례 「인터넷 없음」 → 4번째 차례(4초 간격)에 확인 성공 → ok", async () => {
    setOnline(false);
    await evaluateAfterDibayTrouble(deps(() => Promise.resolve({}), { t: 0 }));
    let ticks = 0;
    const rawFetch = vi.fn(async () => new Response("{}", { status: 200 }));
    const waits: number[] = [];
    await verifyAfterOnline({ rawFetch: rawFetch as unknown as typeof fetch, now: () => 0, stallMs: 8000 }, async (ms) => {
      waits.push(ms);
      ticks += 1;
      if (ticks >= 4) setOnline(true);
    });
    expect(waits).toEqual([1000, 2000, 4000, 4000]);
    expect(rawFetch).toHaveBeenCalledTimes(1);
    expect(getNetworkHealthState()).toBe("ok");
  });
  it("계속 「인터넷 없음」이면 전체 기다림 30초에서 멈춘다(요청 0)", async () => {
    setOnline(false);
    await evaluateAfterDibayTrouble(deps(() => Promise.resolve({}), { t: 0 }));
    const rawFetch = vi.fn();
    const waits: number[] = [];
    await verifyAfterOnline({ rawFetch: rawFetch as unknown as typeof fetch, now: () => 0, stallMs: 8000 }, async (ms) => {
      waits.push(ms);
    });
    expect(waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(30_000);
    expect(rawFetch).not.toHaveBeenCalled();
  });
});
