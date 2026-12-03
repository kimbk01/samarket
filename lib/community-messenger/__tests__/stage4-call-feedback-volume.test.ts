/**
 * 어드민 알림음 4단계 A — 웹 수신 벨 볼륨 출처 = 어드민 SSOT(하한 20%), 어드민 데이터 없으면 옛 표 값.
 * 발신 연결음은 수신 볼륨 × 0.625 그대로. 반복(loop)·멈춤 동작은 그대로.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let legacyCfg: { incoming_ringtone_volume?: number } | null = null;

vi.mock("@/lib/notifications/notification-sound-unlock", () => ({ unlockNotificationSoundAudio: vi.fn() }));
vi.mock("@/lib/permissions/speaker-output-preference", () => ({ applyPreferredSinkToHtmlAudioElement: vi.fn() }));
vi.mock("@/lib/community-messenger/call-tone-web-audio", () => ({
  primeWebAudioCallToneContextFromUserGesture: vi.fn(),
  startWebAudioCallTone: vi.fn(() => null),
  closePrimedWebAudioCallToneContext: vi.fn(),
}));
vi.mock("@/lib/community-messenger/messenger-call-sound-config-client", () => ({
  fetchMessengerCallSoundConfig: vi.fn(async () => null),
  getMessengerCallSoundConfigCache: () => legacyCfg,
  resolveMessengerCallEndSoundUrl: () => null,
  resolveMessengerCallMissedSoundUrl: () => null,
  resolveMessengerCallToneUrl: () => null,
}));
vi.mock("@/lib/community-messenger/cm-call-debug", () => ({
  cmCallAudioCleanup: vi.fn(),
  cmCallLatencyInfo: vi.fn(),
}));
vi.mock("@/lib/notifications/notification-sound-ssot-client-hydrate", () => ({
  ensureNotificationSoundSsotHydratedForClient: vi.fn(async () => {}),
}));

import {
  buildRegistrySnapshot,
  hydrateNotificationSoundSnapshotFromRows,
  resetNotificationSoundSsotSnapshotForTests,
} from "@/lib/notifications/notification-sound-resolver";
import {
  startCommunityMessengerCallTone,
  stopCommunityMessengerCallTone,
} from "@/lib/community-messenger/call-feedback-sound";
import type { NotificationSoundMappingRow } from "@/lib/notifications/notification-sound-types";

class FakeAudio {
  static created: FakeAudio[] = [];
  src: string;
  volume = 1;
  loop = false;
  preload = "";
  crossOrigin: string | null = null;
  currentTime = 0;
  paused = true;
  constructor(src: string) {
    this.src = src;
    FakeAudio.created.push(this);
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
}

const ASSET = {
  id: "DIBAY-SND-905001",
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

function mapping(eventKey: string, volume: number): NotificationSoundMappingRow {
  return { ...buildRegistrySnapshot().mappings.get(eventKey)!, asset_id: ASSET.id, volume };
}

describe("stage4 A — 웹 수신 벨 볼륨", () => {
  beforeEach(() => {
    vi.stubGlobal("window", {} as Window & typeof globalThis);
    vi.stubGlobal("Audio", FakeAudio);
    FakeAudio.created = [];
    legacyCfg = null;
    resetNotificationSoundSsotSnapshotForTests();
  });
  afterEach(() => {
    stopCommunityMessengerCallTone();
    resetNotificationSoundSsotSnapshotForTests();
    vi.unstubAllGlobals();
  });

  it("어드민 SSOT 수신 행 volume 으로 울린다(옛 표 값 무시)", async () => {
    legacyCfg = { incoming_ringtone_volume: 0.9 };
    await hydrateNotificationSoundSnapshotFromRows({ assets: [ASSET], mappings: [mapping("call_incoming_voice", 0.4)] });
    await startCommunityMessengerCallTone("incoming", { callKind: "voice" });
    const a = FakeAudio.created.at(-1)!;
    expect(a.src).toBe(ASSET.file_url);
    expect(a.volume).toBeCloseTo(0.4);
    expect(a.loop).toBe(true);
  });

  it("어드민 값이 20% 아래면 20% 로 울린다", async () => {
    await hydrateNotificationSoundSnapshotFromRows({ assets: [ASSET], mappings: [mapping("call_incoming_video", 0)] });
    await startCommunityMessengerCallTone("incoming", { callKind: "video" });
    expect(FakeAudio.created.at(-1)!.volume).toBeCloseTo(0.2);
  });

  it("발신 연결음 = 수신 SSOT 볼륨 × 0.625 (발신 행 볼륨은 안 씀)", async () => {
    await hydrateNotificationSoundSnapshotFromRows({
      assets: [ASSET],
      mappings: [mapping("call_incoming_voice", 0.8), mapping("call_outgoing_voice", 0.05)],
    });
    await startCommunityMessengerCallTone("outgoing", { callKind: "voice" });
    expect(FakeAudio.created.at(-1)!.volume).toBeCloseTo(0.5);
  });

  it("멈춤은 그대로 — stop 하면 pause", async () => {
    await hydrateNotificationSoundSnapshotFromRows({ assets: [ASSET], mappings: [mapping("call_incoming_voice", 0.5)] });
    const tone = await startCommunityMessengerCallTone("incoming", { callKind: "voice" });
    const a = FakeAudio.created.at(-1)!;
    expect(a.paused).toBe(false);
    tone.stop();
    expect(a.paused).toBe(true);
  });
});
