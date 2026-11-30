/**
 * W1 (2026-11-30 실기): 기기 쪽 통화가 끝났는데 웹 감시가 10초마다 서버 생존 신호를 보내 서버가 통화를 무기한
 * 「통화 중」으로 유지했다. 기기가 이 통화를 갖고 있지 않다는 응답이 연속 2번이면 서버 신호를 멈춰야 한다.
 * docs/audit/call-one-side-end-matrix-2026-11-30.md
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const patchCallSessionHeartbeat = vi.fn(async () => ({ ok: true }));
const probeNativeActiveCallId = vi.fn();
const nativeHeartbeat = vi.fn(async () => ({ ok: true }));
let isNativePlatform = true;
let policySupported = true;

vi.mock("@/lib/call/call-server-heartbeat-client", () => ({
  patchCallSessionHeartbeat: (...args: unknown[]) => patchCallSessionHeartbeat(...(args as [])),
}));
vi.mock("@/lib/call/logging/call-flow-log", () => ({ logDibayCallFlow: vi.fn() }));
vi.mock("@/lib/platform/capacitor-native", () => ({ isCapacitorNativePlatform: () => isNativePlatform }));
vi.mock("@/lib/call/native/native-call-service", () => ({
  isNativeCallTerminationPolicySupported: () => policySupported,
  probeNativeActiveCallId: () => probeNativeActiveCallId(),
  nativeCallService: {
    heartbeat: (...args: unknown[]) => nativeHeartbeat(...(args as [])),
    getActiveCallId: async () => null,
  },
}));
vi.mock("@/lib/call/native/native-outgoing-bridge", () => ({ isNativeEstablishmentOwned: async () => true }));
vi.mock("@/lib/community-messenger/call-engine", () => ({ callEngineActions: { patch: vi.fn() } }));

import {
  CALL_HEARTBEAT_INTERVAL_MS,
  isCallHeartbeatWatchdogActive,
  startCallHeartbeatWatchdog,
  stopCallHeartbeatWatchdog,
} from "@/lib/call/native/call-heartbeat-watchdog";

async function advanceIntervals(n: number) {
  for (let i = 0; i < n; i += 1) {
    await vi.advanceTimersByTimeAsync(CALL_HEARTBEAT_INTERVAL_MS);
  }
}

describe("call heartbeat watchdog — 기기 쪽 통화가 끝나면 서버 신호를 멈춘다 (W1)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    patchCallSessionHeartbeat.mockClear();
    nativeHeartbeat.mockClear();
    probeNativeActiveCallId.mockReset();
    isNativePlatform = true;
    policySupported = true;
  });
  afterEach(() => {
    stopCallHeartbeatWatchdog(undefined, "test_cleanup");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("기기가 「통화 없음」을 2번 연속 응답하면 감시를 멈추고 서버 신호를 더 보내지 않는다", async () => {
    probeNativeActiveCallId.mockResolvedValue({ kind: "none" });
    startCallHeartbeatWatchdog("call-1", "test");
    expect(patchCallSessionHeartbeat).toHaveBeenCalledTimes(1); // 시작 ping
    await advanceIntervals(1); // 없음 1번 — 엇갈림일 수 있어 아직 보냄
    expect(patchCallSessionHeartbeat).toHaveBeenCalledTimes(2);
    await advanceIntervals(1); // 없음 2번 — 멈춤
    expect(isCallHeartbeatWatchdogActive("call-1")).toBe(false);
    await advanceIntervals(6); // 1분 더 지나도
    expect(patchCallSessionHeartbeat).toHaveBeenCalledTimes(2);
  });

  it("기기가 다른 통화를 갖고 있으면 이 통화의 감시는 멈춘다", async () => {
    probeNativeActiveCallId.mockResolvedValue({ kind: "active", callId: "call-2" });
    startCallHeartbeatWatchdog("call-1", "test");
    await advanceIntervals(3);
    expect(isCallHeartbeatWatchdogActive("call-1")).toBe(false);
    expect(patchCallSessionHeartbeat).toHaveBeenCalledTimes(2);
  });

  it("기기가 이 통화를 갖고 있으면 계속 보낸다", async () => {
    probeNativeActiveCallId.mockResolvedValue({ kind: "active", callId: "call-1" });
    startCallHeartbeatWatchdog("call-1", "test");
    await advanceIntervals(5);
    expect(isCallHeartbeatWatchdogActive("call-1")).toBe(true);
    expect(patchCallSessionHeartbeat).toHaveBeenCalledTimes(6);
  });

  it("한 번 「없음」 뒤 다시 「있음」이면 세기를 다시 시작한다(멈추지 않음)", async () => {
    probeNativeActiveCallId
      .mockResolvedValueOnce({ kind: "none" })
      .mockResolvedValueOnce({ kind: "active", callId: "call-1" })
      .mockResolvedValueOnce({ kind: "none" })
      .mockResolvedValue({ kind: "active", callId: "call-1" });
    startCallHeartbeatWatchdog("call-1", "test");
    await advanceIntervals(5);
    expect(isCallHeartbeatWatchdogActive("call-1")).toBe(true);
    expect(patchCallSessionHeartbeat).toHaveBeenCalledTimes(6);
  });

  it("조회 실패(unknown)는 「없음」으로 보지 않는다 — 기존 동작", async () => {
    probeNativeActiveCallId.mockResolvedValue({ kind: "unknown" });
    startCallHeartbeatWatchdog("call-1", "test");
    await advanceIntervals(5);
    expect(isCallHeartbeatWatchdogActive("call-1")).toBe(true);
    expect(patchCallSessionHeartbeat).toHaveBeenCalledTimes(6);
  });

  it("웹(앱 아님)·판단 함수 없는 구 바이너리는 확인하지 않는다 — 기존 동작", async () => {
    probeNativeActiveCallId.mockResolvedValue({ kind: "none" });
    isNativePlatform = false;
    startCallHeartbeatWatchdog("call-1", "test");
    await advanceIntervals(3);
    expect(probeNativeActiveCallId).not.toHaveBeenCalled();
    expect(patchCallSessionHeartbeat).toHaveBeenCalledTimes(4);
    stopCallHeartbeatWatchdog("call-1", "t");

    isNativePlatform = true;
    policySupported = false;
    patchCallSessionHeartbeat.mockClear();
    startCallHeartbeatWatchdog("call-1", "test");
    await advanceIntervals(3);
    expect(probeNativeActiveCallId).not.toHaveBeenCalled();
    expect(patchCallSessionHeartbeat).toHaveBeenCalledTimes(4);
  });
});
