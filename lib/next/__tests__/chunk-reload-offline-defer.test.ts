// @vitest-environment jsdom
/**
 * 실기 2026-12-04 09:50 (Xiaomi 104 · 운영 5bbf02c): 비행기 모드에서 라운지 → 조각 실패 → 인터넷 없이 문서 새로고침
 * → 안드로이드 「연결 안 됨」 화면. 인터넷 없음이면 새로고침을 미루고, 연결 복귀 신호 때 1번 한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/telemetry/entry-telemetry.client", () => ({ noteEntryFailure: vi.fn(), noteEntryUpdateReload: vi.fn(), noteEntryUpdateSkip: vi.fn() }));
let liveCall: unknown = null;
vi.mock("@/lib/call/own-live-call", () => ({ readOwnLiveCall: () => liveCall }));

import {
  SAMARKET_CHUNK_RELOAD_BUILD_KEY,
  canScheduleChunkReloadThisBuild,
  resetChunkReloadConnectivityWaitForTest,
  scheduleChunkReloadOncePerBuild,
} from "@/lib/next/import-with-chunk-retry";
import { CONNECTIVITY_RESTORED_EVENT, dispatchConnectivityRestored } from "@/lib/net/connectivity-restored-event";

let reload: ReturnType<typeof vi.fn>;
const realLocation = window.location;
let online = true;

beforeEach(() => {
  sessionStorage.clear();
  resetChunkReloadConnectivityWaitForTest();
  reload = vi.fn();
  online = true;
  liveCall = null;
  Object.defineProperty(window, "location", { configurable: true, value: { ...realLocation, reload } });
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  vi.stubEnv("NEXT_PUBLIC_WEB_DEPLOY_SHA", "abc1234");
});
afterEach(() => {
  Object.defineProperty(window, "location", { configurable: true, value: realLocation });
  vi.unstubAllEnvs();
});

describe("인터넷 없음 — 조각 새로고침 보류", () => {
  it("인터넷 없을 때 실패하면 새로고침하지 않고 빌드 1회 표시도 쓰지 않는다", () => {
    online = false;
    expect(scheduleChunkReloadOncePerBuild()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(SAMARKET_CHUNK_RELOAD_BUILD_KEY)).toBeNull();
    expect(canScheduleChunkReloadThisBuild()).toBe(false);
  });

  it("연결 복귀 신호가 오면 그때 1번 새로고침", () => {
    online = false;
    scheduleChunkReloadOncePerBuild();
    scheduleChunkReloadOncePerBuild(); // 실패가 여러 번 와도 대기는 1개
    online = true;
    dispatchConnectivityRestored("health_ok");
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(SAMARKET_CHUNK_RELOAD_BUILD_KEY)).toBe("abc1234");
    dispatchConnectivityRestored("health_ok");
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("이미 이 빌드에서 새로고침했으면 연결 복귀 때도 다시 하지 않는다(무한 새로고침 방지 유지)", () => {
    sessionStorage.setItem(SAMARKET_CHUNK_RELOAD_BUILD_KEY, "abc1234");
    online = false;
    scheduleChunkReloadOncePerBuild();
    online = true;
    window.dispatchEvent(new CustomEvent(CONNECTIVITY_RESTORED_EVENT, { detail: { source: "x" } }));
    expect(reload).not.toHaveBeenCalled();
  });

  it("연결이 돌아온 때 통화 중이면 새로고침하지 않는다", () => {
    online = false;
    scheduleChunkReloadOncePerBuild();
    online = true;
    liveCall = { callId: "c1" };
    dispatchConnectivityRestored("health_ok");
    expect(reload).not.toHaveBeenCalled();
  });

  it("인터넷이 있으면 예전처럼 바로 새로고침", () => {
    expect(scheduleChunkReloadOncePerBuild()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
