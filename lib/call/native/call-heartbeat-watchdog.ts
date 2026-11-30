"use client";

import { patchCallSessionHeartbeat } from "@/lib/call/call-server-heartbeat-client";
import { logDibayCallFlow } from "@/lib/call/logging/call-flow-log";
import { isCapacitorNativePlatform } from "@/lib/platform/capacitor-native";
import {
  isNativeCallTerminationPolicySupported,
  nativeCallService,
  probeNativeActiveCallId,
} from "@/lib/call/native/native-call-service";
import { isNativeEstablishmentOwned } from "@/lib/call/native/native-outgoing-bridge";
import { callEngineActions } from "@/lib/community-messenger/call-engine";

/** force-stop 은 onTaskRemoved 미보장 — JS↔Native heartbeat 로 보완 */
export const CALL_HEARTBEAT_INTERVAL_MS = 10_000;
export const CALL_HEARTBEAT_TIMEOUT_MS = 35_000;
/**
 * 앱(네이티브 통화 소유)에서 기기 쪽 통화가 이 callId 를 더 갖고 있지 않다는 응답이 연속 몇 번이면 웹 감시를 멈추는지.
 * 1번은 시작·전환 순간의 엇갈림일 수 있어 2번(약 20초)으로 둔다. 조회 실패(unknown)는 세지 않는다(기존 동작 유지).
 * docs/audit/call-one-side-end-matrix-2026-11-30.md W1
 */
export const CALL_HEARTBEAT_NATIVE_NOT_OWNER_STOP_COUNT = 2;

type WatchdogHandle = {
  callId: string;
  intervalId: ReturnType<typeof setInterval> | null;
  timeoutId: ReturnType<typeof setTimeout> | null;
  lastPingAt: number;
  nativeNotOwnerCount: number;
};

let activeWatchdog: WatchdogHandle | null = null;

/**
 * CallClient heartbeat ownership SSOT.
 *
 * - `start`: Web Agora joined on active session (CallClient may start)
 * - `retain`: active session without joined — Native-established path may own watchdog;
 *   `!joined` alone MUST NOT stop
 * - `stop`: terminal / idle / non-active lifecycle only
 */
export type CallClientHeartbeatAction = "start" | "stop" | "retain";

export function resolveCallClientHeartbeatAction(input: {
  isTerminal: boolean;
  phase: string;
  joined: boolean;
}): CallClientHeartbeatAction {
  if (input.isTerminal) return "stop";
  if (input.phase === "idle") return "stop";
  if (input.phase === "active" && input.joined) return "start";
  if (input.phase === "active") return "retain";
  return "stop";
}

function clearWatchdogTimers(handle: WatchdogHandle): void {
  if (handle.intervalId != null) {
    clearInterval(handle.intervalId);
    handle.intervalId = null;
  }
  if (handle.timeoutId != null) {
    clearTimeout(handle.timeoutId);
    handle.timeoutId = null;
  }
}

export function isCallHeartbeatWatchdogActive(callId?: string): boolean {
  if (!activeWatchdog) return false;
  if (!callId?.trim()) return true;
  return activeWatchdog.callId === callId.trim();
}

export function getActiveCallHeartbeatWatchdogCallId(): string | null {
  return activeWatchdog?.callId ?? null;
}

async function pingNativeHeartbeat(callId: string): Promise<void> {
  if (!isCapacitorNativePlatform()) return;
  try {
    await nativeCallService.heartbeat(callId);
  } catch {
    /* native plugin optional */
  }
}

async function pingServerHeartbeat(callId: string, reconnecting: boolean): Promise<void> {
  try {
    const result = await patchCallSessionHeartbeat(callId, { reconnecting });
    if (result.ok) {
      console.info("[DIBAY_CALL] heartbeat_patch_ok", { callId, at: Date.now(), reconnecting });
    }
  } catch {
    /* best-effort */
  }
}

function scheduleTimeout(handle: WatchdogHandle): void {
  if (handle.timeoutId != null) clearTimeout(handle.timeoutId);
  handle.timeoutId = setTimeout(() => {
    void (async () => {
      const elapsed = Date.now() - handle.lastPingAt;
      if (elapsed < CALL_HEARTBEAT_TIMEOUT_MS - 500) return;
      if (isCapacitorNativePlatform()) {
        const nativeId = (await nativeCallService.getActiveCallId())?.trim();
        if (nativeId && nativeId === handle.callId) {
          handle.lastPingAt = Date.now();
          scheduleTimeout(handle);
          return;
        }
        // W1 (call-termination-authority-audit): 종료 판단 함수가 있는 앱에서 Native Runtime 이 이 통화를 소유하면
        // 웹 타이머는 서버 end 를 보내지 않는다(백그라운드에서 웹 타이머가 멈췄다 깨어난 것뿐일 수 있다).
        // 통화 생존은 Native heartbeat·서버 heartbeat 정리가 판단한다.
        if (isNativeCallTerminationPolicySupported() && (await isNativeEstablishmentOwned(handle.callId))) {
          logDibayCallFlow("call_heartbeat_timeout", {
            sessionId: handle.callId,
            callId: handle.callId,
            elapsedMs: elapsed,
            reason: "js_watchdog_native_owned_skip",
          });
          handle.lastPingAt = Date.now();
          scheduleTimeout(handle);
          return;
        }
      }
      logDibayCallFlow("call_heartbeat_timeout", {
        sessionId: handle.callId,
        callId: handle.callId,
        elapsedMs: elapsed,
        reason: "js_watchdog",
      });
      stopCallHeartbeatWatchdog(handle.callId, "js_watchdog_timeout");
      await callEngineActions.patch({
        callId: handle.callId,
        action: "end",
        init: { clientEndedReason: "heartbeat_timeout" },
        source: "heartbeat_watchdog",
      });
    })();
  }, CALL_HEARTBEAT_TIMEOUT_MS);
}

/** 통화 active 구간 — 주기 ping + 무응답 시 end */
export function startCallHeartbeatWatchdog(callId: string, source = "unspecified"): void {
  const sid = callId.trim();
  if (!sid || typeof window === "undefined") return;

  stopCallHeartbeatWatchdog(sid, "restart_before_start");

  const handle: WatchdogHandle = {
    callId: sid,
    intervalId: null,
    timeoutId: null,
    lastPingAt: Date.now(),
    nativeNotOwnerCount: 0,
  };
  activeWatchdog = handle;

  logDibayCallFlow(
    "call_heartbeat_watchdog_start",
    { sessionId: sid, callId: sid, source },
    { repeat: true },
  );

  const ping = () => {
    handle.lastPingAt = Date.now();
    logDibayCallFlow("call_heartbeat_ping", { sessionId: sid, callId: sid }, { repeat: true });
    void pingNativeHeartbeat(sid);
    void pingServerHeartbeat(sid, false);
    scheduleTimeout(handle);
  };

  /**
   * W1 (2026-11-30 실기): 기기 쪽 통화가 끝났는데 웹 상태가 아직 active 면 이 감시가 10초마다 서버 생존 신호를 보내
   * 서버가 통화를 「통화 중」으로 무기한 유지했다(상대·나 둘 다 다른 통화가 막힘). 앱에서는 기기가 이 통화를 아직
   * 갖고 있는지 매번 확인하고, 연속으로 「없음」이면 서버 신호를 보내지 않고 멈춘다. 통화 생존은 기기 쪽 생존 신호
   * (NativeActiveCallHeartbeatOwner, 10초)가 계속 맡는다. 웹·구 바이너리(판단 함수 없음)·조회 실패는 기존 동작.
   */
  const intervalPing = () => {
    void (async () => {
      if (activeWatchdog !== handle) return;
      if (await isNativeNoLongerOwningCall(sid)) {
        if (activeWatchdog !== handle) return;
        handle.nativeNotOwnerCount += 1;
        if (handle.nativeNotOwnerCount >= CALL_HEARTBEAT_NATIVE_NOT_OWNER_STOP_COUNT) {
          stopCallHeartbeatWatchdog(sid, "native_not_owner");
          return;
        }
      } else {
        handle.nativeNotOwnerCount = 0;
      }
      if (activeWatchdog !== handle) return;
      ping();
    })();
  };

  ping();
  handle.intervalId = setInterval(intervalPing, CALL_HEARTBEAT_INTERVAL_MS);
}

/** 앱에서 기기 쪽 통화가 이 callId 를 갖고 있지 않다고 「확실히」 응답했는지 (조회 실패·웹·구 바이너리는 false). */
async function isNativeNoLongerOwningCall(callId: string): Promise<boolean> {
  if (!isCapacitorNativePlatform() || !isNativeCallTerminationPolicySupported()) return false;
  const probe = await probeNativeActiveCallId();
  if (probe.kind === "none") return true;
  if (probe.kind === "active") return probe.callId !== callId;
  return false;
}

export function stopCallHeartbeatWatchdog(callId?: string, reason = "unspecified"): void {
  if (!activeWatchdog) return;
  if (callId?.trim() && activeWatchdog.callId !== callId.trim()) return;
  const stoppedId = activeWatchdog.callId;
  clearWatchdogTimers(activeWatchdog);
  activeWatchdog = null;
  logDibayCallFlow(
    "call_heartbeat_watchdog_stop",
    { sessionId: stoppedId, callId: stoppedId, reason, source: reason },
    { repeat: true },
  );
}

export function resetCallHeartbeatWatchdogForTests(): void {
  stopCallHeartbeatWatchdog(undefined, "test_reset");
}
