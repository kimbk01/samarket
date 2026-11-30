// @vitest-environment jsdom
/**
 * 인트로 남은 일 §4-1 (2026-11-30 · Owner 「1단계 진행」): 같은 실행 ID(같은 프로세스)에서 문서가 새로 만들어져도
 * 마지막 성공 뒤 30분 안이면 `launch` 발견(=/api/launch-intro/live)을 다시 하지 않는다. 실행 ID 가 다르면 매번 한다.
 * 고치기 전 코드에서는 두 번째 문서도 fetch 한다(11-30 운영 Android 3건).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const EPOCH = "33333333-3333-4333-8333-333333333333";
const LIVE_OK = { ok: true, revision: 7, state: "active", publication: null };
let epoch = EPOCH;
let current: { stop?: () => void } = {};

async function flush() {
  for (let i = 0; i < 4; i += 1) await new Promise((r) => setTimeout(r, 0));
}

/** 새 문서 = 모듈을 새로 읽는다(메모리 상태 없음, localStorage 는 남음 — 같은 웹뷰 저장소) */
async function loadDiscovery() {
  vi.resetModules();
  vi.doMock("@/lib/launch-intro/launch-epoch", async (orig) => ({
    ...(await orig<typeof import("@/lib/launch-intro/launch-epoch")>()),
    readLaunchEpoch: () => epoch,
  }));
  vi.doMock("@/lib/launch-intro/os-release-owner", () => ({ onLaunchOsReleased: (cb: () => void) => cb() }));
  vi.doMock("@/lib/launch-intro/native-intro-client", () => ({ syncNativeIntroPool: async () => true }));
  vi.doMock("@/lib/launch-intro/cache", () => ({
    readLaunchIntroIndex: () => ({ schema: 1, revision: 7, state: "active", publication: null, promotedAt: "x" }),
    promoteLaunchIntroIndex: () => true,
    acquireLaunchIntroAssets: async () => true,
    collectLaunchIntroAssetGarbage: async () => {},
    expireInactiveLaunchIntroIndex: () => null,
    startInactiveRetentionClock: () => null,
  }));
  vi.doMock("@/lib/launch-intro/startup-destination", () => ({
    getLaunchDestination: () => ({ destination: "community", reason: "x", snapshot: null }),
  }));
  const m = await import("@/lib/launch-intro/discovery");
  current = { stop: m.__stopLaunchIntroDiscoveryForTests };
  return m;
}

describe("launchIntroLaunchDiscoverySkippable (순수 판정)", () => {
  it("같은 실행 ID·30분 안이면 건너뜀 · 다른 실행 ID·30분 이상·저장 없음·시계 역행이면 한다", async () => {
    const m = await loadDiscovery();
    const half = 30 * 60 * 1000;
    expect(m.launchIntroLaunchDiscoverySkippable({ epoch: EPOCH, at: 1000 }, EPOCH, 1000 + half - 1)).toBe(true);
    expect(m.launchIntroLaunchDiscoverySkippable({ epoch: EPOCH, at: 1000 }, EPOCH, 1000 + half)).toBe(false);
    expect(m.launchIntroLaunchDiscoverySkippable({ epoch: "other", at: 1000 }, EPOCH, 1001)).toBe(false);
    expect(m.launchIntroLaunchDiscoverySkippable(null, EPOCH, 1001)).toBe(false);
    expect(m.launchIntroLaunchDiscoverySkippable({ epoch: EPOCH, at: 5000 }, EPOCH, 1000)).toBe(false);
    expect(m.launchIntroLaunchDiscoverySkippable({ epoch: EPOCH, at: "x" }, EPOCH, 1001)).toBe(false);
  });
});

describe("같은 프로세스에서 새 문서 (동작)", () => {
  let now = 5_000_000;
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    now = 5_000_000;
    epoch = EPOCH;
    window.localStorage.clear();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    fetchMock = vi.fn(async () => ({ ok: true, json: async () => LIVE_OK }));
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    current.stop?.();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    for (const m of [
      "@/lib/launch-intro/launch-epoch",
      "@/lib/launch-intro/os-release-owner",
      "@/lib/launch-intro/native-intro-client",
      "@/lib/launch-intro/cache",
      "@/lib/launch-intro/startup-destination",
    ])
      vi.doUnmock(m);
  });

  it("첫 문서는 발견하고, 같은 실행 ID 의 두 번째 문서(5분 뒤)는 발견하지 않는다", async () => {
    (await loadDiscovery()).startLaunchIntroDiscovery();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    current.stop?.();
    now += 5 * 60 * 1000;
    (await loadDiscovery()).startLaunchIntroDiscovery();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("같은 실행 ID 라도 30분이 지났거나, 실행 ID 가 다르면(진짜 새 실행) 다시 발견한다", async () => {
    (await loadDiscovery()).startLaunchIntroDiscovery();
    await flush();
    current.stop?.();
    now += 30 * 60 * 1000;
    (await loadDiscovery()).startLaunchIntroDiscovery();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    current.stop?.();
    epoch = "44444444-4444-4444-8444-444444444444";
    now += 60 * 1000;
    (await loadDiscovery()).startLaunchIntroDiscovery();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("첫 발견이 실패했으면(성공 기록 없음) 두 번째 문서는 다시 발견한다", async () => {
    fetchMock.mockImplementationOnce(async () => ({ ok: false, json: async () => ({}) }));
    (await loadDiscovery()).startLaunchIntroDiscovery();
    await flush();
    current.stop?.();
    now += 60 * 1000;
    (await loadDiscovery()).startLaunchIntroDiscovery();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
