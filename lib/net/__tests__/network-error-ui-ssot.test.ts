import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  NETWORK_HEALTH_TROUBLED_RECHECK_MAX,
  NETWORK_HEALTH_TROUBLED_RECHECK_MAX_TURNS,
  __resetNetworkHealthForTest,
  evaluateAfterDibayTrouble,
  getNetworkHealthCause,
  getNetworkHealthState,
  recheckWhileTroubled,
  recheckWhileTroubledVisible,
} from "@/lib/net/network-health.client";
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
  it("글이 보이는 동안 첫 쪽 다시 받기 실패: 상자·실패 화면 없음 · 무한 스크롤 유지 · 네트워크면 복귀 때 1회", () => {
    expect(decideCommunityFeedFailure({ append: false, rowsVisible: true, network: true })).toEqual({
      showFailureScreen: false,
      stopLoadMore: false,
      retryFirstPageOnReconnect: true,
      resumeLoadMoreOnReconnect: false,
    });
    expect(decideCommunityFeedFailure({ append: false, rowsVisible: true, network: false }).showFailureScreen).toBe(false);
  });

  it("글이 없을 때 실패: 단일 실패 화면 + 무한 스크롤 끔", () => {
    expect(decideCommunityFeedFailure({ append: false, rowsVisible: false, network: true })).toEqual({
      showFailureScreen: true,
      stopLoadMore: true,
      retryFirstPageOnReconnect: true,
      resumeLoadMoreOnReconnect: false,
    });
  });

  it("다음 쪽 서버 오류(띠 없음)도 복귀 때 다시 켬 — 조용히 영구 멈춤 없음", () => {
    expect(decideCommunityFeedFailure({ append: true, rowsVisible: true, network: false })).toMatchObject({
      showFailureScreen: false,
      stopLoadMore: true,
      resumeLoadMoreOnReconnect: true,
    });
  });

  it("다음 쪽 실패: 무한 스크롤만 멈추고, 네트워크면 복귀 때 다시 켬(멈춘 채 남지 않음)", () => {
    expect(decideCommunityFeedFailure({ append: true, rowsVisible: true, network: true })).toEqual({
      showFailureScreen: false,
      stopLoadMore: true,
      retryFirstPageOnReconnect: false,
      resumeLoadMoreOnReconnect: true,
    });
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
