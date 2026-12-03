/**
 * 어드민 알림음 4단계 — 통화 벨 볼륨(하한 20% · 어드민 SSOT 기준 · 행 없으면 옛 표 값) · 반복 저장 닫힘 · 저장 검증 하한.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CALL_RING_LEGACY_DEFAULT_VOLUME,
  clampCallRingVolume,
  resolveCallSoundPolicy,
  resolveIncomingCallRingVolume,
} from "@/lib/notifications/call-sound-policy";
import {
  buildRegistrySnapshot,
  hydrateNotificationSoundSnapshotFromRows,
  resetNotificationSoundSsotSnapshotForTests,
} from "@/lib/notifications/notification-sound-resolver";
import {
  isRepeatRingEvent,
  validateRepeatCountForEvent,
} from "@/lib/notifications/notification-sound-ssot-repeat-policy";
import { validateMappingPatch } from "@/lib/notifications/notification-sound-ssot-admin-validation";
import type { NotificationSoundMappingRow } from "@/lib/notifications/notification-sound-types";

function mapping(eventKey: string, volume: number, extra?: Partial<NotificationSoundMappingRow>): NotificationSoundMappingRow {
  const base = buildRegistrySnapshot().mappings.get(eventKey)!;
  return { ...base, volume, ...extra };
}

describe("stage4 call ring volume — policy", () => {
  beforeEach(() => resetNotificationSoundSsotSnapshotForTests());
  afterEach(() => resetNotificationSoundSsotSnapshotForTests());

  it("clampCallRingVolume: 0.2~1 고정, 숫자 아니면 null", () => {
    expect(clampCallRingVolume(0)).toBe(0.2);
    expect(clampCallRingVolume(0.1)).toBe(0.2);
    expect(clampCallRingVolume(0.55)).toBe(0.55);
    expect(clampCallRingVolume(3)).toBe(1);
    expect(clampCallRingVolume(Number.NaN)).toBeNull();
    expect(clampCallRingVolume("0.5")).toBeNull();
    expect(clampCallRingVolume(undefined)).toBeNull();
  });

  it("어드민 데이터 적용(hydrated) → volumeSource admin, SSOT mapping volume 그대로(하한 적용)", async () => {
    await hydrateNotificationSoundSnapshotFromRows({
      mappings: [mapping("call_incoming_voice", 0.4), mapping("call_incoming_video", 0.05)],
    });
    const voice = resolveCallSoundPolicy("call_incoming_voice", { platform: "web" });
    expect(voice.volumeSource).toBe("admin");
    expect(voice.volume).toBe(0.4);
    const video = resolveCallSoundPolicy("call_incoming_video", { platform: "web" });
    expect(video.volume).toBe(0.2);
  });

  it("레지스트리(어드민 행 없음) → volumeSource registry", () => {
    const p = resolveCallSoundPolicy("call_incoming_voice", { platform: "web" });
    expect(p.volumeSource).toBe("registry");
  });

  it("resolveIncomingCallRingVolume: admin → SSOT 값, registry → 옛 표 값(하한), 둘 다 없으면 0.72", () => {
    expect(resolveIncomingCallRingVolume({ volume: 0.35, volumeSource: "admin" }, 0.9)).toBe(0.35);
    expect(resolveIncomingCallRingVolume({ volume: 0.7, volumeSource: "registry" }, 0.9)).toBe(0.9);
    expect(resolveIncomingCallRingVolume({ volume: 0.7, volumeSource: "registry" }, 0.05)).toBe(0.2);
    expect(resolveIncomingCallRingVolume({ volume: 0.7, volumeSource: "registry" }, undefined)).toBe(
      CALL_RING_LEGACY_DEFAULT_VOLUME
    );
    expect(resolveIncomingCallRingVolume({ volume: 0.7, volumeSource: "registry" }, "x")).toBe(0.72);
  });
});

describe("stage4 — 통화 반복 저장 닫힘", () => {
  it("call_incoming_* 는 반복 이벤트가 아니다", () => {
    expect(isRepeatRingEvent("call_incoming_voice")).toBe(false);
    expect(isRepeatRingEvent("call_incoming_video")).toBe(false);
  });

  it("call_incoming_* 반복 2~5 저장 거절, 1은 허용", () => {
    for (const key of ["call_incoming_voice", "call_incoming_video"]) {
      for (const n of [2, 3, 5]) {
        const r = validateRepeatCountForEvent(key, n);
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error).toBe("repeat_not_allowed_for_once_event");
      }
      expect(validateRepeatCountForEvent(key, 1).ok).toBe(true);
    }
  });

  it("매장·관리자 반복 이벤트는 그대로 2~5 허용", () => {
    expect(validateRepeatCountForEvent("delivery_order_created_owner", 3).ok).toBe(true);
    expect(validateRepeatCountForEvent("admin_report_received", 5).ok).toBe(true);
  });
});

describe("stage4 — 저장 검증 볼륨 하한(통화 수신 행만)", () => {
  const ctx = { validAssetIds: new Set<string>(), assetsById: new Map() };

  it("call_incoming_* volume < 0.2 거절, 0.2 이상 허용", () => {
    const low = validateMappingPatch({ event_key: "call_incoming_voice", asset_id: "DIBAY-SND-040", volume: 0.1 }, ctx);
    expect(low.ok).toBe(false);
    if (!low.ok) {
      expect(low.error).toBe("invalid volume");
      expect(low.field).toBe("volume");
    }
    expect(
      validateMappingPatch({ event_key: "call_incoming_video", asset_id: "DIBAY-SND-041", volume: 0.2 }, ctx).ok
    ).toBe(true);
  });

  it("통화 수신 밖 행은 0 도 허용(기존 그대로)", () => {
    expect(
      validateMappingPatch({ event_key: "call_missed", asset_id: "DIBAY-SND-044", volume: 0 }, ctx).ok
    ).toBe(true);
    expect(
      validateMappingPatch({ event_key: "call_outgoing_voice", asset_id: "DIBAY-SND-042", volume: 0.05 }, ctx).ok
    ).toBe(true);
  });

  it("call_incoming_* repeat_count 3 저장 거절", () => {
    const r = validateMappingPatch(
      { event_key: "call_incoming_voice", asset_id: "DIBAY-SND-040", volume: 0.5, repeat_count: 3 },
      ctx
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("repeat_not_allowed_for_once_event");
  });
});
