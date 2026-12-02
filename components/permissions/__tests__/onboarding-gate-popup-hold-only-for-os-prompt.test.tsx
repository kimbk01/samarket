// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 광고 감사 2026-12-01 §1 ②: 로그인 후 권한 흐름은 **OS 권한 창이 실제로 뜰 수 있을 때만** 팝업 광고를 보류한다.
 * 예전에는 권한이 이미 정해진 기기에서도 확인하는 동안 보류를 켰다 꺼서, 보이던 팝업이 깜박였다.
 * 권한 흐름 자체(알림 → iOS 마이크·카메라 → Android 전체 화면 알림)는 그대로 불린다.
 */

const h = vi.hoisted(() => ({
  platform: "android" as "android" | "ios",
  snapshot: { receiveReady: true } as Record<string, unknown>,
  canPrompt: false,
  showGuide: false,
  media: { microphone: "granted", camera: "granted" } as Record<string, string>,
  gateDuring: { notification: [] as boolean[], media: [] as boolean[], fsi: [] as boolean[] },
  flags: { permissionGate: false },
  calls: [] as string[],
}));

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("@/lib/stores/use-stores-home-overlay-defer-until-input", () => ({
  useStoresHomeOverlayDeferUntilInput: () => false,
}));
vi.mock("@/components/addresses/MandatoryAddressGate", () => ({ SAMARKET_ADDRESSES_UPDATED_EVENT: "x-addr" }));
vi.mock("@/lib/permissions/dibay-post-login-onboarding-gate", () => ({
  canAttemptPostLoginOnboardingGate: () => true,
  DIBAY_POST_LOGIN_ONBOARDING_PROFILE_RETRY_EVENT: "x-retry",
  isPostLoginOnboardingBlockedByAddressGate: async () => false,
  isPostLoginOnboardingPathEligible: () => true,
  notifyPostLoginOnboardingProfileRetry: () => {},
  schedulePostLoginOnboardingOpen: (run: () => void) => run(),
}));
vi.mock("@/lib/permissions/permission-manager/notification-permission-manager", () => ({
  syncNotificationState: async () => h.snapshot,
  getCachedNotificationReceiveSnapshot: () => h.snapshot,
  shouldShowNotificationGuide: () => h.showGuide,
  canRequestOsNotificationPrompt: () => h.canPrompt,
}));
vi.mock("@/lib/permissions/permission-manager/notification-onboarding-flow", () => ({
  runNotificationGuideFlow: async () => {
    h.calls.push("notification");
    h.gateDuring.notification.push(h.flags.permissionGate);
    return "granted";
  },
}));
vi.mock("@/lib/permissions/post-login-call-media-os-request", () => ({
  requestPostLoginCallMediaOsPermissions: async () => {
    h.calls.push("media");
    h.gateDuring.media.push(h.flags.permissionGate);
    return "already_decided";
  },
}));
vi.mock("@/lib/call/native/native-call-permissions", () => ({
  checkNativeCallOsPermissions: async () => h.media,
}));
vi.mock("@/lib/permissions/permission-manager/post-login-full-screen-intent-check", () => ({
  runPostLoginFullScreenIntentCheck: async () => {
    h.calls.push("fsi");
    h.gateDuring.fsi.push(h.flags.permissionGate);
    return "granted";
  },
}));
vi.mock("@/lib/platform/capacitor-native", () => ({
  isCapacitorNativePlatform: () => true,
  resolveCapacitorShellPlatform: () => h.platform,
}));
vi.mock("@/lib/auth/dibay-session-manager", () => ({ subscribeDibayAuthStateChange: () => () => {} }));
vi.mock("@/lib/auth/client-consent-state", () => ({ DIBAY_LEGAL_CONSENT_COMPLETED_EVENT: "x-consent" }));
vi.mock("@/lib/app-boot/app-boot-store", () => ({ subscribeAppBoot: () => () => {} }));
vi.mock("@/lib/platform-popup/popup-critical-runtime-flags", () => ({
  patchPlatformPopupCriticalRuntimeFlags: (p: { permissionGate?: boolean }) => {
    if (typeof p.permissionGate === "boolean") h.flags.permissionGate = p.permissionGate;
  },
}));

import { DiBaYDevicePermissionOnboardingGate } from "@/components/permissions/DiBaYDevicePermissionOnboardingGate";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  h.platform = "android";
  h.snapshot = { receiveReady: true };
  h.canPrompt = false;
  h.showGuide = false;
  h.media = { microphone: "granted", camera: "granted" };
  h.gateDuring = { notification: [], media: [], fsi: [] };
  h.flags.permissionGate = false;
  h.calls = [];
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

async function mountAndRun() {
  await act(async () => {
    root.render(<DiBaYDevicePermissionOnboardingGate />);
  });
  await act(async () => {
    vi.advanceTimersByTime(400);
  });
  for (let i = 0; i < 10; i++) await act(async () => {});
}

describe("권한 흐름 — 팝업 보류는 OS 창이 뜰 수 있을 때만", () => {
  it("Android · 알림 이미 허용: 흐름은 그대로 돌고 팝업 보류는 한 번도 켜지지 않는다", async () => {
    await mountAndRun();
    expect(h.calls).toEqual(["notification", "fsi"]);
    expect(h.gateDuring.notification).toEqual([false]);
    expect(h.gateDuring.fsi).toEqual([false]);
    expect(h.flags.permissionGate).toBe(false);
  });

  it("Android · 알림 창을 띄울 수 있음: 알림 단계 동안만 보류", async () => {
    h.snapshot = { receiveReady: false };
    h.showGuide = true;
    h.canPrompt = true;
    await mountAndRun();
    expect(h.gateDuring.notification).toEqual([true]);
    expect(h.flags.permissionGate).toBe(false);
  });

  it("iOS · 마이크·카메라 이미 정함: 보류 없음", async () => {
    h.platform = "ios";
    await mountAndRun();
    expect(h.calls).toEqual(["notification", "media"]);
    expect(h.gateDuring.media).toEqual([false]);
    expect(h.flags.permissionGate).toBe(false);
  });

  it("iOS · 마이크 창이 남음: 그 단계 동안만 보류", async () => {
    h.platform = "ios";
    h.media = { microphone: "prompt_available", camera: "granted" };
    await mountAndRun();
    expect(h.gateDuring.media).toEqual([true]);
    expect(h.gateDuring.notification).toEqual([false]);
    expect(h.flags.permissionGate).toBe(false);
  });
});
