/** @vitest-environment jsdom */
/**
 * W4 — Android 이벤트 음원 채널 동기화 JS 계약.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  NOTIFICATION_SOUND_ASSETS,
  NOTIFICATION_SOUND_EVENTS,
} from "@/lib/notifications/notification-sound-registry";
import {
  getNotificationSoundSsotSnapshot,
  hydrateNotificationSoundSnapshotFromRows,
  resetNotificationSoundSsotSnapshotForTests,
} from "@/lib/notifications/notification-sound-resolver";

const { syncEventSounds, platform } = vi.hoisted(() => ({
  syncEventSounds: vi.fn(async (_options: unknown): Promise<Record<string, unknown>> => ({ ok: true })),
  platform: { native: true, shell: "android" as "android" | "ios" | null },
}));

vi.mock("@capacitor/core", () => ({
  registerPlugin: () => ({ syncEventSounds }),
}));

vi.mock("@/lib/platform/capacitor-native", () => ({
  isCapacitorNativePlatform: () => platform.native,
  resolveCapacitorShellPlatform: () => platform.shell,
}));

import {
  buildNativeEventSoundEntries,
  nativeEventSoundEntriesSignature,
  resetNativeNotificationSoundChannelSyncForTests,
  syncNativeNotificationSoundChannelsBestEffort,
} from "@/lib/notifications/native-notification-sound-channel-sync";

const CALL_CHANNEL = /^(dibay_calls_|dibay_native_voice_|dibay_native_video_|dibay_incoming_calls|dibay_active_call)/;

async function hydrateAllCustom(): Promise<void> {
  const assets = NOTIFICATION_SOUND_ASSETS.map((a) => ({
    ...a,
    kind: "dibay_custom" as const,
    file_url: `https://cdn.example.test/sounds/${a.id}.mp3`,
  }));
  await hydrateNotificationSoundSnapshotFromRows({
    assets,
    events: NOTIFICATION_SOUND_EVENTS.map((e) => ({ ...e })),
    mappings: [],
  });
}

describe("W4 native notification sound channel sync", () => {
  beforeEach(() => {
    resetNotificationSoundSsotSnapshotForTests();
    resetNativeNotificationSoundChannelSyncForTests();
    syncEventSounds.mockClear();
    platform.native = true;
    platform.shell = "android";
  });
  afterEach(() => {
    resetNotificationSoundSsotSnapshotForTests();
  });

  it("never includes call_* events or call channels", async () => {
    await hydrateAllCustom();
    const entries = buildNativeEventSoundEntries();
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(e.eventKey.startsWith("call_")).toBe(false);
      expect(CALL_CHANNEL.test(e.baseChannelId)).toBe(false);
    }
  });

  it("언어 SSOT S8-4a: 채널 이름 재료로 한국어(label)·영어(labelEn) 이름을 함께 보낸다", async () => {
    await hydrateAllCustom();
    const entries = buildNativeEventSoundEntries();
    expect(entries.some((e) => e.labelEn !== "")).toBe(true);
    for (const e of entries) {
      expect(typeof e.labelEn).toBe("string");
      expect(/[가-힣]/.test(e.labelEn)).toBe(false);
    }
  });

  it("custom https asset → url+assetId; non-https → empty (base channel default sound)", async () => {
    await hydrateAllCustom();
    for (const e of buildNativeEventSoundEntries()) {
      if (e.url) {
        expect(e.url.startsWith("https://")).toBe(true);
        expect(e.assetId).not.toBe("");
      } else {
        expect(e.assetId).toBe("");
      }
    }
  });

  it("signature is deterministic", async () => {
    await hydrateAllCustom();
    const a = nativeEventSoundEntriesSignature(buildNativeEventSoundEntries());
    const b = nativeEventSoundEntriesSignature(buildNativeEventSoundEntries());
    expect(a).toBe(b);
  });

  it("no-op before admin hydrate and on web", async () => {
    await syncNativeNotificationSoundChannelsBestEffort();
    expect(syncEventSounds).not.toHaveBeenCalled();
    await hydrateAllCustom();
    platform.native = false;
    await syncNativeNotificationSoundChannelsBestEffort();
    platform.native = true;
    platform.shell = null;
    await syncNativeNotificationSoundChannelsBestEffort();
    expect(syncEventSounds).not.toHaveBeenCalled();
  });

  it("3-2: iPhone 도 같은 메서드로 동기화 — 맞춤 파일(dibay_custom)만 주소, Android 기준 채널 V2 는 싣지 않음", async () => {
    await hydrateAllCustom();
    platform.shell = "ios";
    await syncNativeNotificationSoundChannelsBestEffort();
    expect(syncEventSounds).toHaveBeenCalledTimes(1);
    const sent = (syncEventSounds.mock.calls[0]?.[0] as { entries: Array<Record<string, unknown>> }).entries;
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.some((e) => typeof e.url === "string" && e.url !== "")).toBe(true);
    for (const e of sent) {
      expect(String(e.eventKey).startsWith("call_")).toBe(false);
      expect("baseChannelIdV2" in e).toBe(false);
    }
  });

  it("3-2: iPhone 은 DIBAY 기본음(dibay_default)을 받지 않는다 · Android 는 받는다", async () => {
    const assets = NOTIFICATION_SOUND_ASSETS.map((a) => ({
      ...a,
      kind: "dibay_default" as const,
      file_url: `https://cdn.example.test/sounds/${a.id}.mp3`,
    }));
    await hydrateNotificationSoundSnapshotFromRows({
      assets,
      events: NOTIFICATION_SOUND_EVENTS.map((e) => ({ ...e })),
      mappings: [],
    });
    const snap = getNotificationSoundSsotSnapshot();
    expect(buildNativeEventSoundEntries(snap, "ios").every((e) => e.url === "" && e.assetId === "")).toBe(true);
    expect(buildNativeEventSoundEntries(snap, "android").some((e) => e.url !== "")).toBe(true);
  });

  it("3-2 재감사: iPhone 은 ogg·webm 맞춤 음원을 받지 않는다 · Android 는 받는다", async () => {
    const assets = NOTIFICATION_SOUND_ASSETS.map((a, i) => ({
      ...a,
      kind: "dibay_custom" as const,
      file_url: `https://cdn.example.test/sounds/${a.id}.${i % 2 ? "ogg" : "webm"}`,
    }));
    await hydrateNotificationSoundSnapshotFromRows({
      assets,
      events: NOTIFICATION_SOUND_EVENTS.map((e) => ({ ...e })),
      mappings: [],
    });
    const snap = getNotificationSoundSsotSnapshot();
    expect(buildNativeEventSoundEntries(snap, "ios").every((e) => e.url === "" && e.assetId === "")).toBe(true);
    expect(buildNativeEventSoundEntries(snap, "android").some((e) => e.url !== "")).toBe(true);
  });

  it("3-2: Android 혜택 항목은 baseChannelIdV2=dibay_benefit_v1(구 baseChannelId 그대로), 나머지는 V2 없음", async () => {
    await hydrateAllCustom();
    const entries = buildNativeEventSoundEntries();
    const benefit = entries.find((e) => e.eventKey === "item_campaign_marketing");
    expect(benefit?.baseChannelId).toBe("dibay_admin_notice_v1");
    expect(benefit?.baseChannelIdV2).toBe("dibay_benefit_v1");
    expect(entries.filter((e) => e.baseChannelIdV2).map((e) => e.eventKey)).toEqual(["item_campaign_marketing"]);
    expect(nativeEventSoundEntriesSignature(entries)).toContain("dibay_benefit_v1");
  });

  it("3-2: 플러그인 없는 구 iOS 앱(UNIMPLEMENTED) → 조용히 끝, 다시 시도 안 함", async () => {
    await hydrateAllCustom();
    platform.shell = "ios";
    syncEventSounds.mockRejectedValueOnce(Object.assign(new Error("not implemented"), { code: "UNIMPLEMENTED" }));
    await expect(syncNativeNotificationSoundChannelsBestEffort()).resolves.toBeUndefined();
    await syncNativeNotificationSoundChannelsBestEffort();
    expect(syncEventSounds).toHaveBeenCalledTimes(1);
  });

  it("syncs once per unique snapshot (dedupe)", async () => {
    await hydrateAllCustom();
    await syncNativeNotificationSoundChannelsBestEffort();
    await syncNativeNotificationSoundChannelsBestEffort();
    expect(syncEventSounds).toHaveBeenCalledTimes(1);
  });

  it("old APK (UNIMPLEMENTED) → swallowed, stops retrying", async () => {
    await hydrateAllCustom();
    syncEventSounds.mockRejectedValueOnce(Object.assign(new Error("not implemented"), { code: "UNIMPLEMENTED" }));
    await expect(syncNativeNotificationSoundChannelsBestEffort()).resolves.toBeUndefined();
    await syncNativeNotificationSoundChannelsBestEffort();
    expect(syncEventSounds).toHaveBeenCalledTimes(1);
  });

  it("transient failure → retried on next hydrate", async () => {
    await hydrateAllCustom();
    syncEventSounds.mockRejectedValueOnce(new Error("boom"));
    await syncNativeNotificationSoundChannelsBestEffort();
    await syncNativeNotificationSoundChannelsBestEffort();
    expect(syncEventSounds).toHaveBeenCalledTimes(2);
  });
});
