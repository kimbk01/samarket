/** @vitest-environment jsdom */
/**
 * 관리자 운영 알림음 재생기 — 감사 SD4·SD9 (docs/audit/admin-full-audit-2026-12-03.md §5-1).
 * 고치기 전: 잠금 해제는 AudioContext·무음 1회, 재생은 매번 새 Audio — 성공 전에 「풀림」 고정, 실패는 콘솔뿐.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notifications/notification-sound-ssot-client-hydrate", () => ({
  isNotificationSoundSsotClientReady: () => true,
  waitForNotificationSoundSsotClientReady: async () => true,
}));
vi.mock("@/lib/notifications/notification-sound-resolver", () => ({
  resolveNotificationSound: () => ({
    eventKey: "admin_ops_received",
    enabled: true,
    kind: "file",
    webUrl: "/sounds/admin.mp3",
    volume: 0.6,
    repeatCount: 2,
  }),
}));

import {
  __resetAdminSoundPlayerForTests,
  enableAdminSoundWithTest,
  getAdminSoundStatus,
  playAdminOpsSound,
  prewarmAdminOpsSound,
  probeAdminSoundStatus,
  unlockAdminSound,
} from "@/lib/admin/sound/admin-sound-player";

class FakeCtx {
  static instances: FakeCtx[] = [];
  static resumeWorks = true;
  state: AudioContextState = "suspended";
  started = 0;
  gains: number[] = [];
  destination = {};
  constructor() {
    FakeCtx.instances.push(this);
  }
  async resume() {
    if (FakeCtx.resumeWorks) this.state = "running";
  }
  async decodeAudioData() {
    return { duration: 1 } as unknown as AudioBuffer;
  }
  createBufferSource() {
    return { buffer: null, connect: () => {}, start: () => (this.started += 1) };
  }
  createGain() {
    const g = { gain: { value: 1 }, connect: () => {} };
    queueMicrotask(() => this.gains.push(g.gain.value));
    return g;
  }
}

const audioPlays: string[] = [];
let audioPlayRejects = false;

beforeEach(() => {
  __resetAdminSoundPlayerForTests();
  FakeCtx.instances = [];
  FakeCtx.resumeWorks = true;
  audioPlays.length = 0;
  audioPlayRejects = false;
  vi.stubGlobal("AudioContext", FakeCtx);
  vi.stubGlobal(
    "Audio",
    class {
      volume = 1;
      constructor(public src: string) {}
      play() {
        audioPlays.push(this.src);
        return audioPlayRejects ? Promise.reject(new Error("NotAllowedError")) : Promise.resolve();
      }
    }
  );
  vi.stubGlobal("fetch", async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
  vi.useFakeTimers({ toFake: ["setTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

describe("admin sound player", () => {
  it("처음 열 때 브라우저가 막고 있으면 「막힘」(띠 표시용) — 소리는 내지 않음", () => {
    expect(probeAdminSoundStatus()).toBe("blocked");
    expect(audioPlays).toHaveLength(0);
  });

  it("SD4 — 잠금 해제는 running 이 돼야 「준비」, 실패하면 다음 입력에 다시 시도", async () => {
    FakeCtx.resumeWorks = false;
    expect(await unlockAdminSound()).toBe(false);
    expect(getAdminSoundStatus()).toBe("blocked");
    FakeCtx.resumeWorks = true;
    expect(await unlockAdminSound()).toBe(true);
    expect(getAdminSoundStatus()).toBe("ready");
    expect(FakeCtx.instances).toHaveLength(1);
  });

  it("SD4 — 디코드해 둔 소리는 풀어 둔 같은 AudioContext 로 재생 (반복 횟수·음량 SSOT)", async () => {
    await unlockAdminSound();
    prewarmAdminOpsSound("admin_ops_received");
    await flush();
    await playAdminOpsSound("admin_ops_received");
    vi.advanceTimersByTime(800);
    await flush();
    const ctx = FakeCtx.instances[0]!;
    expect(ctx.started).toBe(2);
    expect(ctx.gains).toEqual([0.6, 0.6]);
    expect(audioPlays).toHaveLength(0);
  });

  it("SD9 — 디코드 전이고 HTMLAudio 도 막히면 「막힘」으로 바뀐다(셸 띠)", async () => {
    audioPlayRejects = true;
    await playAdminOpsSound("admin_ops_received");
    await flush();
    expect(audioPlays).toEqual(["/sounds/admin.mp3"]);
    expect(getAdminSoundStatus()).toBe("blocked");
  });

  it("잠긴 채 재생을 시도해 막히면 「blocked」를 돌려준다(띠·탭 제목 깜빡임 판정) · 나면 「played」", async () => {
    audioPlayRejects = true;
    expect(await playAdminOpsSound("admin_ops_received")).toBe("blocked");
    audioPlayRejects = false;
    expect(await playAdminOpsSound("admin_ops_received")).toBe("played");
  });

  it("「알림음 켜기」 — 누르면 잠금을 풀고 시험 소리 1번", async () => {
    expect(await enableAdminSoundWithTest("admin_ops_received")).toBe(true);
    await flush();
    expect(getAdminSoundStatus()).toBe("ready");
    expect(audioPlays.length + FakeCtx.instances[0]!.started).toBeGreaterThan(0);
  });
});
