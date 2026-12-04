"use client";

import { App } from "@capacitor/app";
import { recoverNativeGoogleLoginIfPending } from "@/lib/auth/native/start-native-google-login.client";
import { NATIVE_OAUTH_BRIDGE_READY_TIMEOUT_MS } from "@/lib/auth/oauth/native-oauth-contract";
import { isNativeGoogleLoginAvailable, waitForCapacitorBridgeReady } from "@/lib/platform/capacitor-native";

let googleNativeRecoverBootstrapRegistered = false;

/**
 * 복귀 1번에 1번 — 같은 복귀에 앱 활성·문서 보임·pageshow 가 거의 동시에 와서 복구 확인이 최대 3번 돌았다
 * (설계 `app-resume-nav-flicker-design-2026-12-04` 3-3 · 감사 4절 중복). 진행 중이면 합류하고, 끝난 뒤 2초 안 신호는 같은 복귀로 본다.
 */
const GOOGLE_RECOVER_RESUME_DEDUPE_MS = 2_000;
let recoverInFlight: Promise<void> | null = null;
let lastRecoverAt = 0;

function tryRecoverGoogleNativeLoginOnce(): Promise<void> {
  if (recoverInFlight) return recoverInFlight;
  const now = Date.now();
  if (now - lastRecoverAt < GOOGLE_RECOVER_RESUME_DEDUPE_MS) return Promise.resolve();
  lastRecoverAt = now;
  recoverInFlight = tryRecoverGoogleNativeLogin().finally(() => {
    recoverInFlight = null;
  });
  return recoverInFlight;
}

async function tryRecoverGoogleNativeLogin(): Promise<void> {
  if (!isNativeGoogleLoginAvailable()) return;
  const ready = await waitForCapacitorBridgeReady({
    timeoutMs: NATIVE_OAUTH_BRIDGE_READY_TIMEOUT_MS,
  }).catch(() => false);
  if (!ready) return;
  await recoverNativeGoogleLoginIfPending().catch(() => false);
}

/** Google 계정 UI 복귀·프로세스 재시작 후 exchange pending 을 앱 전역에서 복구한다. */
export function registerGoogleNativeRecoverBootstrap(): void {
  if (typeof window === "undefined" || googleNativeRecoverBootstrapRegistered) return;
  googleNativeRecoverBootstrapRegistered = true;

  void tryRecoverGoogleNativeLoginOnce();

  void App.addListener("appStateChange", ({ isActive }) => {
    if (isActive) void tryRecoverGoogleNativeLoginOnce();
  }).catch(() => undefined);

  const onVisible = () => {
    if (document.visibilityState === "visible") void tryRecoverGoogleNativeLoginOnce();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("pageshow", onVisible);
}
