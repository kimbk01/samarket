/**
 * 어드민 알림음 4단계 C — iPhone 통화 벨 파일 동기화(알림 동기화와 분리). 기준 빌드 null 동안은 아무것도 안 한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { syncCallRingSounds, syncEventSounds } = vi.hoisted(() => ({
  syncCallRingSounds: vi.fn(async (_o: unknown) => ({ ok: true })),
  syncEventSounds: vi.fn(async (_o: unknown) => ({ ok: true })),
}));

vi.mock("@capacitor/core", () => ({
  registerPlugin: () => ({ syncCallRingSounds, syncEventSounds }),
}));
vi.mock("@/lib/platform/capacitor-native", () => ({
  isCapacitorNativePlatform: () => true,
  resolveCapacitorShellPlatform: () => "ios",
}));

import {
  buildRegistrySnapshot,
  hydrateNotificationSoundSnapshotFromRows,
  resetNotificationSoundSsotSnapshotForTests,
} from "@/lib/notifications/notification-sound-resolver";
import {
  buildNativeCallRingSoundEntries,
  resetNativeCallRingSoundSyncForTests,
  syncNativeCallRingSoundsBestEffort,
} from "@/lib/notifications/native-call-ring-sound-sync";
import { buildNativeEventSoundEntries } from "@/lib/notifications/native-notification-sound-channel-sync";
import type { NotificationSoundMappingRow } from "@/lib/notifications/notification-sound-types";

const ASSET = {
  id: "DIBAY-SND-907001",
  label: "ring.mp3",
  kind: "dibay_custom" as const,
  domain: "call_voice" as const,
  file_path: null,
  file_url: "https://cdn.example.com/ring.mp3",
  ios_sound_name: null,
  android_channel_base: "dibay_calls_incoming",
  legacy_source: null,
  enabled: true,
};

function mapping(eventKey: string, extra?: Partial<NotificationSoundMappingRow>): NotificationSoundMappingRow {
  return { ...buildRegistrySnapshot().mappings.get(eventKey)!, asset_id: ASSET.id, ...extra };
}

describe("stage4 C — 통화 벨 동기화", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {} as Window & typeof globalThis);
    syncCallRingSounds.mockClear();
    syncEventSounds.mockClear();
    resetNativeCallRingSoundSyncForTests();
    resetNotificationSoundSsotSnapshotForTests();
  });
  afterEach(() => {
    resetNotificationSoundSsotSnapshotForTests();
    vi.unstubAllGlobals();
  });

  it("꺼짐(기준 null — 지금)이면 iOS·어드민 데이터가 있어도 네이티브를 부르지 않는다", async () => {
    await hydrateNotificationSoundSnapshotFromRows({ assets: [ASSET], mappings: [mapping("call_incoming_voice")] });
    await syncNativeCallRingSoundsBestEffort();
    expect(syncCallRingSounds).not.toHaveBeenCalled();
  });

  it("켜면 call_incoming_* 맞춤 파일만 별도 메서드로 보낸다(알림 메서드 아님)", async () => {
    await hydrateNotificationSoundSnapshotFromRows({
      assets: [ASSET],
      mappings: [mapping("call_incoming_voice"), mapping("call_outgoing_voice"), mapping("call_missed")],
    });
    await syncNativeCallRingSoundsBestEffort(81);
    expect(syncEventSounds).not.toHaveBeenCalled();
    expect(syncCallRingSounds).toHaveBeenCalledTimes(1);
    expect(syncCallRingSounds).toHaveBeenCalledWith({
      entries: [{ eventKey: "call_incoming_voice", assetId: ASSET.id, url: ASSET.file_url }],
    });
  });

  it("무음·기기 기본음·iPhone 재생 불가 형식은 목록에서 빠진다", async () => {
    const snap = await hydrateNotificationSoundSnapshotFromRows({
      assets: [ASSET, { ...ASSET, id: "DIBAY-SND-907002", file_url: "https://cdn.example.com/ring.ogg" }],
      mappings: [
        mapping("call_incoming_voice", { enabled: false }),
        mapping("call_incoming_video", { asset_id: "DIBAY-SND-907002" }),
      ],
    });
    expect(buildNativeCallRingSoundEntries(snap, (u) => u)).toEqual([]);
    const snap2 = await hydrateNotificationSoundSnapshotFromRows({
      assets: [ASSET],
      mappings: [mapping("call_incoming_voice", { use_device_default: true })],
    });
    expect(buildNativeCallRingSoundEntries(snap2, (u) => u)).toEqual([]);
  });

  it("알림 동기화 목록은 지금처럼 call_* 를 담지 않는다", async () => {
    const snap = await hydrateNotificationSoundSnapshotFromRows({
      assets: [ASSET],
      mappings: [mapping("call_incoming_voice")],
    });
    for (const platform of ["android", "ios"] as const) {
      expect(buildNativeEventSoundEntries(snap, platform).some((e) => e.eventKey.startsWith("call_"))).toBe(false);
    }
  });
});
