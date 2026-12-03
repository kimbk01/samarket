/**
 * 알림 3단계 3-2 (2026-12-03) — 새 앱용 필드: Android 혜택 채널(androidChannelIdV2) · 무음+진동(soundModeV2) ·
 * iPhone 맞춤 소리(aps.sound = dibay_n_<assetId>.caf, 빌드 80 이상). 구 필드는 그대로, 통화 payload 는 한 바이트도 안 바뀐다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationSideEffectPayloadOut } from "@/lib/notifications/publish-notification-side-effect";
import { buildWebPushJsonPayload } from "@/lib/push/dispatch/build-web-push-json-payload";
import { buildApnsAlertBody } from "@/lib/push/dispatch/apns-sender-impl";
import {
  IOS_CUSTOM_NOTIFICATION_SOUND_MIN_BUILD,
  iosNotificationSoundFileName,
  parseNotificationAppBuildNumber,
  resolveIosCustomNotificationSoundFile,
} from "@/lib/push/dispatch/ios-notification-custom-sound";
import {
  adminSilencedPushSoundModeV2,
  withPushSoundMode,
} from "@/lib/push/dispatch/push-sound-mode";
import {
  ANDROID_BENEFIT_CHANNEL_ID,
  androidChannelIdV2ForEventKey,
} from "@/lib/notifications/notification-android-channel-v2";
import { filterUserDevicePushTargets } from "@/lib/push/dispatch/filter-user-device-push-targets";
import { NOTIFICATION_SOUND_ASSETS, NOTIFICATION_SOUND_EVENTS } from "@/lib/notifications/notification-sound-registry";
import {
  hydrateNotificationSoundSnapshotFromRows,
  resetNotificationSoundSsotSnapshotForTests,
} from "@/lib/notifications/notification-sound-resolver";

const FIXED_NOW = new Date("2026-12-03T00:00:00.000Z");

function out(partial: Partial<NotificationSideEffectPayloadOut> = {}): NotificationSideEffectPayloadOut {
  return {
    user_id: "user-1",
    notification_type: "marketing",
    title: "t",
    body: "b",
    link_url: "/events",
    link_url_absolute: null,
    occurred_at: "2026-12-03T00:00:00.000Z",
    meta: {},
    ...partial,
  };
}

const benefitMeta = {
  kind: "admin_marketing_banner",
  event_key: "item_campaign_marketing",
  android_channel_id: "dibay_admin_notice_v1",
  sound_asset_id: "DIBAY-SND-001",
};

describe("B · Android 혜택 채널 — androidChannelIdV2 (구 필드 그대로)", () => {
  it("혜택 항목 소리 키 → V2 = dibay_benefit_v1, androidChannelId 는 공지 채널 그대로", () => {
    const data = buildWebPushJsonPayload(out({ meta: benefitMeta })).data;
    expect(data.androidChannelId).toBe("dibay_admin_notice_v1");
    expect(data.androidChannelIdV2).toBe(ANDROID_BENEFIT_CHANNEL_ID);
  });

  it("혜택이 아닌 공지 → V2 없음", () => {
    const data = buildWebPushJsonPayload(
      out({ meta: { ...benefitMeta, event_key: "admin_notice_received" } })
    ).data;
    expect(data.androidChannelId).toBe("dibay_admin_notice_v1");
    expect("androidChannelIdV2" in data).toBe(false);
  });

  it("매핑 상수: 혜택 소리 키만 V2, 통화 키·빈 값은 null", () => {
    expect(androidChannelIdV2ForEventKey("item_campaign_marketing")).toBe("dibay_benefit_v1");
    expect(androidChannelIdV2ForEventKey("item_campaign_system")).toBeNull();
    expect(androidChannelIdV2ForEventKey("call_voice_incoming")).toBeNull();
    expect(androidChannelIdV2ForEventKey("")).toBeNull();
    expect(androidChannelIdV2ForEventKey(null)).toBeNull();
  });
});

describe("D · 무음+진동 — soundModeV2 (어드민 끔만)", () => {
  it("withPushSoundMode silent + V2 → FCM soundMode=silent(구 앱) + soundModeV2=silent_vibrate(새 앱)", () => {
    const data = buildWebPushJsonPayload(withPushSoundMode(out({ meta: benefitMeta }), "silent", "silent_vibrate")).data;
    expect(data.soundMode).toBe("silent");
    expect(data.soundModeV2).toBe("silent_vibrate");
  });

  it("silent 만(회원 설정 무음) → soundModeV2 없음", () => {
    const data = buildWebPushJsonPayload(withPushSoundMode(out({ meta: benefitMeta }), "silent")).data;
    expect(data.soundMode).toBe("silent");
    expect("soundModeV2" in data).toBe(false);
  });

  it("no_vibrate 에는 V2 를 싣지 않는다(meta 에 넣어도)", () => {
    const withMeta = out({ meta: { ...benefitMeta, push_sound_mode: "no_vibrate", push_sound_mode_v2: "silent_vibrate" } });
    const data = buildWebPushJsonPayload(withMeta).data;
    expect(data.soundMode).toBe("no_vibrate");
    expect("soundModeV2" in data).toBe(false);
    expect(withPushSoundMode(out(), "no_vibrate", "silent_vibrate").meta).toEqual({ push_sound_mode: "no_vibrate" });
  });

  it("판정: 어드민 끔 + 회원 설정 그대로 → silent_vibrate · 회원 무음/진동 끔·어드민 켜짐 → null", () => {
    expect(adminSilencedPushSoundModeV2(null, "silent")).toBe("silent_vibrate");
    expect(adminSilencedPushSoundModeV2("silent", "silent")).toBeNull();
    expect(adminSilencedPushSoundModeV2("no_vibrate", "silent")).toBeNull();
    expect(adminSilencedPushSoundModeV2(null, null)).toBeNull();
    expect(adminSilencedPushSoundModeV2("silent", null)).toBeNull();
  });

  it("meta 보정 키(push_sound_mode_v2)는 FCM 필드 이름으로 새지 않는다", () => {
    const data = buildWebPushJsonPayload(withPushSoundMode(out({ meta: benefitMeta }), "silent", "silent_vibrate")).data;
    expect("push_sound_mode_v2" in data).toBe(false);
    expect("push_sound_mode" in data).toBe(false);
  });
});

describe("통화 payload 불변 — 새 meta·소리 키가 있어도 FCM data 가 한 바이트도 안 바뀐다", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const callCases: Array<{ name: string; out: NotificationSideEffectPayloadOut; opts: Record<string, unknown> }> = [
    {
      name: "수신 통화",
      out: out({
        notification_type: "community_messenger_incoming_call",
        meta: { session_id: "s-1", caller_id: "c-1", caller_name: "A", kind: "voice", event_key: "call_voice_incoming", android_channel_id: "dibay_calls_incoming_v7", sound_asset_id: "DIBAY-SND-040" },
      }),
      opts: { call_push_kind: "incoming_call" },
    },
    {
      name: "부재중 통화",
      out: out({
        notification_type: "community_messenger_missed_call",
        meta: { session_id: "s-2", room_id: "r-1", caller_id: "c-1", event_key: "missed_call", android_channel_id: "dibay_calls_missed_v1" },
      }),
      opts: { call_push_kind: "missed_call" },
    },
    {
      name: "통화 취소",
      out: out({ notification_type: "community_messenger_call_canceled", meta: { session_id: "s-3", event_key: "call_ended" } }),
      opts: { call_push_kind: "call_canceled" },
    },
    {
      name: "통화 거절",
      out: out({ notification_type: "notification", meta: { session_id: "s-4", event_key: "call_rejected" } }),
      opts: { call_push_kind: "call_rejected" },
    },
  ];

  for (const c of callCases) {
    it(`${c.name}: 혜택 소리 키·무음 V2 meta 를 넣어도 출력 동일, 새 필드 없음`, () => {
      const base = buildWebPushJsonPayload(c.out, c.opts).data;
      const meta = c.out.meta as Record<string, unknown>;
      const withTriggers = buildWebPushJsonPayload(
        { ...c.out, meta: { ...meta, push_sound_mode: "silent", push_sound_mode_v2: "silent_vibrate" } },
        c.opts
      ).data;
      expect(withTriggers).toEqual(base);
      const benefitKey = buildWebPushJsonPayload(
        { ...c.out, meta: { ...meta, event_key: "item_campaign_marketing" } },
        c.opts
      ).data;
      expect("androidChannelIdV2" in benefitKey).toBe(false);
      for (const data of [base, withTriggers, benefitKey]) {
        expect("soundMode" in data).toBe(false);
        expect("soundModeV2" in data).toBe(false);
        expect("androidChannelIdV2" in data).toBe(false);
      }
    });
  }
});

describe("C · iPhone 맞춤 소리 — 순수 판정", () => {
  const CUSTOM = "ADMIN-UP-7f3a";
  beforeEach(async () => {
    resetNotificationSoundSsotSnapshotForTests();
    await hydrateNotificationSoundSnapshotFromRows({
      assets: [
        ...NOTIFICATION_SOUND_ASSETS.map((a) => ({ ...a })),
        { ...NOTIFICATION_SOUND_ASSETS[0], id: CUSTOM, kind: "dibay_custom" as const, file_url: "https://cdn.test/a.mp3" },
        { ...NOTIFICATION_SOUND_ASSETS[0], id: "ADMIN-UP-ogg", kind: "dibay_custom" as const, file_url: "https://cdn.test/b.ogg" },
        { ...NOTIFICATION_SOUND_ASSETS[0], id: "ADMIN-UP-webm", kind: "dibay_custom" as const, file_url: "https://cdn.test/c.webm?x=1" },
        { ...NOTIFICATION_SOUND_ASSETS[0], id: "ADMIN-UP-nourl", kind: "dibay_custom" as const, file_url: null, file_path: null },
      ],
      events: NOTIFICATION_SOUND_EVENTS.map((e) => ({ ...e })),
      mappings: [],
    });
  });
  afterEach(() => resetNotificationSoundSsotSnapshotForTests());

  it("빌드 파싱·파일 이름 규칙", () => {
    expect(IOS_CUSTOM_NOTIFICATION_SOUND_MIN_BUILD).toBe(80);
    expect(parseNotificationAppBuildNumber("1.3.1 (79)")).toBe(79);
    expect(parseNotificationAppBuildNumber("1.3.2 (80) ")).toBe(80);
    expect(parseNotificationAppBuildNumber("1.3.2")).toBeNull();
    expect(parseNotificationAppBuildNumber(null)).toBeNull();
    expect(iosNotificationSoundFileName("DIBAY-SND-012")).toBe("dibay_n_DIBAY-SND-012.caf");
    expect(iosNotificationSoundFileName("a/b c.d")).toBe("dibay_n_a_b_c_d.caf");
    expect(iosNotificationSoundFileName("  ")).toBeNull();
  });

  const pushOut = (assetId: string) => out({ meta: { ...benefitMeta, sound_asset_id: assetId } });

  it("빌드 80 이상 + 맞춤 파일 + 통화 아님 → dibay_n_<assetId>.caf", () => {
    expect(resolveIosCustomNotificationSoundFile({ out: pushOut(CUSTOM), isCall: false, appVersion: "1.3.2 (80)" })).toBe(
      `dibay_n_${CUSTOM}.caf`
    );
    expect(resolveIosCustomNotificationSoundFile({ out: pushOut(CUSTOM), isCall: false, appVersion: "1.4.0 (95)" })).toBe(
      `dibay_n_${CUSTOM}.caf`
    );
  });

  it("빌드 79 이하·버전 모름 → null(기본음 그대로)", () => {
    expect(resolveIosCustomNotificationSoundFile({ out: pushOut(CUSTOM), isCall: false, appVersion: "1.3.1 (79)" })).toBeNull();
    expect(resolveIosCustomNotificationSoundFile({ out: pushOut(CUSTOM), isCall: false, appVersion: null })).toBeNull();
    expect(resolveIosCustomNotificationSoundFile({ out: pushOut(CUSTOM), isCall: false, appVersion: "1.3.2" })).toBeNull();
  });

  it("iPhone 이 변환 못 하는 형식(ogg·webm)·주소 없는 맞춤 음원 → null (재감사)", () => {
    for (const id of ["ADMIN-UP-ogg", "ADMIN-UP-webm", "ADMIN-UP-nourl"]) {
      expect(resolveIosCustomNotificationSoundFile({ out: pushOut(id), isCall: false, appVersion: "1.3.2 (80)" })).toBeNull();
    }
  });

  it("통화 → 항상 null", () => {
    expect(resolveIosCustomNotificationSoundFile({ out: pushOut(CUSTOM), isCall: true, appVersion: "1.3.2 (80)" })).toBeNull();
  });

  it("맞춤 파일이 아닌 음원(DIBAY 기본음·무음 자산·모르는 id) → null", () => {
    const builtin = NOTIFICATION_SOUND_ASSETS.find((a) => a.kind !== "dibay_custom");
    expect(builtin).toBeDefined();
    expect(
      resolveIosCustomNotificationSoundFile({ out: pushOut(String(builtin?.id)), isCall: false, appVersion: "1.3.2 (80)" })
    ).toBeNull();
    expect(resolveIosCustomNotificationSoundFile({ out: pushOut("DIBAY-SND-000"), isCall: false, appVersion: "1.3.2 (80)" })).toBeNull();
    expect(resolveIosCustomNotificationSoundFile({ out: pushOut("NOPE"), isCall: false, appVersion: "1.3.2 (80)" })).toBeNull();
  });
});

describe("C · buildApnsAlertBody aps.sound", () => {
  it("맞춤 파일 → 그 이름, 없음 → default, 무음 → 생략", () => {
    expect((buildApnsAlertBody({ title: "t", body: "b", data: {}, customSoundFile: "dibay_n_X.caf" }).aps as Record<string, unknown>).sound).toBe(
      "dibay_n_X.caf"
    );
    expect((buildApnsAlertBody({ title: "t", body: "b", data: {} }).aps as Record<string, unknown>).sound).toBe("default");
    const silent = buildApnsAlertBody({ title: "t", body: "b", data: { soundMode: "silent" }, customSoundFile: "dibay_n_X.caf" });
    expect("sound" in (silent.aps as Record<string, unknown>)).toBe(false);
  });

  it("통화(부재중) alert 본문은 customSoundFile 를 안 넘기면 지금과 같다", () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    try {
      const missed = buildWebPushJsonPayload(
        out({ notification_type: "community_messenger_missed_call", meta: { session_id: "s-9", room_id: "r-9" } }),
        { call_push_kind: "missed_call" }
      );
      const body = buildApnsAlertBody({ title: "t", body: "b", data: missed.data });
      expect((body.aps as Record<string, unknown>).sound).toBe("default");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("대상 행 app_version 전달", () => {
  it("user_devices 행의 app_version 을 대상에 싣고, 없으면 필드 없음", () => {
    const targets = filterUserDevicePushTargets([
      { id: "1", platform: "ios", device_id: "d1", push_token: "t1", push_provider: "apns", app_version: "1.3.2 (80)" },
      { id: "2", platform: "android", device_id: "d2", push_token: "t2", push_provider: "fcm" },
    ]);
    expect(targets[0]?.app_version).toBe("1.3.2 (80)");
    expect(targets[1] && "app_version" in targets[1]).toBe(false);
  });
});
