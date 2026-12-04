"use client";

import { runSingleFlight } from "@/lib/http/run-single-flight";
import {
  clearDeviceRegisterGateForUser,
  DEVICE_REGISTER_SUCCESS_TTL_MS,
  evaluateDeviceRegisterGate,
  markDeviceRegisterFailure,
  markDeviceRegisterSuccess,
  peekDeviceRegisterSuccessAgeMs,
  recordDeviceRegisterProceedAttempt,
} from "@/lib/push/device-register/device-register-gate";
import {
  deviceRegisterIdentityKey,
  deviceRegisterLogPayload,
  type DeviceRegisterIdentity,
  type DeviceRegisterPath,
} from "@/lib/push/device-register/device-register-identity";
import { hasPersistedDeviceRegisterForUser } from "@/lib/push/device-register/device-register-persisted-success";

export type DeviceRegisterPostResult = { ok: true } | { ok: false; error: string };

export type DeviceRegisterPostFn = (identity: DeviceRegisterIdentity) => Promise<DeviceRegisterPostResult>;

const DEFAULT_SUCCESS_TTL_MS = DEVICE_REGISTER_SUCCESS_TTL_MS;

/** login/account-switch 직후 1회 — 성공 TTL·native skip 우회 */
let forceRegisterUserId: string | null = null;

function consumeForceRegisterIfMatches(userId: string): boolean {
  const uid = userId.trim();
  if (!uid || forceRegisterUserId !== uid) return false;
  forceRegisterUserId = null;
  return true;
}

/**
 * 로그인·계정 전환 직후 register 가 TTL/skip 에 막히지 않게 gate 초기화.
 *
 * 진입 재감사 2단계: 새 문서(앱 실행·OS 복원·새로고침)는 화면 쪽 사용자 기록이 비어 있어 매번 이 함수를 부른다.
 * 이 기기에 **같은 사용자의 등록 성공 기록**이 남아 있으면 실제 로그인이 아니다 → 기록을 지우지 않고 강제하지 않는다
 * (같은 식별값은 성공 TTL 동안 건너뛰고, 토큰·앱 버전이 바뀌면 열쇠가 달라져 바로 등록된다).
 * 로그아웃·계정 전환은 저장 기록을 지우므로 다음 로그인은 여기서 강제 등록된다.
 */
export function prepareDeviceRegisterAfterLogin(userId: string): void {
  const uid = userId.trim();
  if (!uid) return;
  if (hasPersistedDeviceRegisterForUser(uid)) return;
  clearDeviceRegisterGateForUser();
  forceRegisterUserId = uid;
}

export function resetDeviceRegisterLoginForceForTests(): void {
  forceRegisterUserId = null;
}

function logCallsites(callsite: string, identity: DeviceRegisterIdentity, extra?: Record<string, unknown>): void {
  if (typeof console === "undefined") return;
  try {
    // eslint-disable-next-line no-console -- Vercel anomaly diagnosis SSOT
    console.info("[device_register] device_register_callsite", deviceRegisterLogPayload(identity, { callsite, ...extra }));
  } catch {
    /* ignore */
  }
}

/**
 * Central SSOT — same userId+deviceId+platform+pushProvider+pushToken POST at most once per TTL.
 * Inflight joins; failure uses exponential backoff.
 */
export async function registerDeviceOnce(
  identity: DeviceRegisterIdentity,
  callsite: string,
  postFn: DeviceRegisterPostFn,
  opts?: { successTtlMs?: number; force?: boolean },
): Promise<DeviceRegisterPostResult> {
  logCallsites(callsite, identity, { phase: "enter" });

  const forceFromLogin = consumeForceRegisterIfMatches(identity.userId);
  const force = opts?.force === true || forceFromLogin;

  if (!force) {
    const gate = evaluateDeviceRegisterGate<DeviceRegisterPostResult>(identity, callsite, {
      successTtlMs: opts?.successTtlMs ?? DEFAULT_SUCCESS_TTL_MS,
    });
    if (gate.action === "skip_same_identity") {
      return { ok: true };
    }
    if (gate.action === "backoff") {
      return { ok: false, error: "register_backoff" };
    }
    if (gate.action === "loop_guard_blocked") {
      return { ok: false, error: "register_loop_guard" };
    }
  }

  const flightKey = `device-register:${deviceRegisterIdentityKey(identity)}`;
  return runSingleFlight(flightKey, async () => {
    if (!force) {
      const recheck = evaluateDeviceRegisterGate<DeviceRegisterPostResult>(identity, callsite, {
        successTtlMs: opts?.successTtlMs ?? DEFAULT_SUCCESS_TTL_MS,
      });
      if (recheck.action === "skip_same_identity") {
        return { ok: true };
      }
      if (recheck.action === "backoff") {
        return { ok: false, error: "register_backoff" };
      }
      if (recheck.action === "loop_guard_blocked") {
        return { ok: false, error: "register_loop_guard" };
      }
    }

    const loop = recordDeviceRegisterProceedAttempt(identity, callsite);
    if (loop.action === "loop_guard_blocked") {
      return { ok: false, error: "register_loop_guard" };
    }

    const startedAt = Date.now();
    const result = await postFn(identity);
    if (result.ok) {
      // 네이티브 경로가 postFn 안에서 이미 성공을 기록했으면 다시 쓰지 않는다. TTL 이 지난 예전 기록은 갱신한다.
      const age = peekDeviceRegisterSuccessAgeMs(identity);
      if (age == null || Date.now() - age < startedAt) {
        markDeviceRegisterSuccess(identity, "js_fetch");
      }
    } else {
      markDeviceRegisterFailure(identity);
    }
    return result;
  });
}

export function shouldSkipDeviceRegisterPost(
  identity: DeviceRegisterIdentity,
  callsite: string,
  opts?: { successTtlMs?: number },
): boolean {
  if (forceRegisterUserId && identity.userId.trim() === forceRegisterUserId) {
    return false;
  }
  const age = peekDeviceRegisterSuccessAgeMs(identity);
  if (age == null) return false;
  const ttl = opts?.successTtlMs ?? DEFAULT_SUCCESS_TTL_MS;
  if (age >= ttl) return false;
  if (typeof console !== "undefined") {
    try {
      // eslint-disable-next-line no-console -- Vercel anomaly diagnosis SSOT
      console.info(
        "[device_register] device_register_skip_same_identity",
        deviceRegisterLogPayload(identity, { callsite, reason: "native_success_ttl", sinceLastMs: age }),
      );
    } catch {
      /* ignore */
    }
  }
  return true;
}

export function markDeviceRegisterNativeSuccess(identity: DeviceRegisterIdentity, callsite: string): void {
  markDeviceRegisterSuccess(identity, "native_http" satisfies DeviceRegisterPath);
  logCallsites(callsite, identity, { phase: "native_success" });
}

export {
  clearDeviceRegisterGateForUser,
  clearDeviceRegisterSuccessForProvider,
  resetDeviceRegisterGateForTests,
} from "@/lib/push/device-register/device-register-gate";
