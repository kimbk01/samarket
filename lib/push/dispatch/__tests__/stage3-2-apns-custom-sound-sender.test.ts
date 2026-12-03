/**
 * 알림 3단계 3-2 — sendApnsToTarget 가 새 빌드·맞춤 파일·통화 아님일 때만 customSoundFile 을 넘긴다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationSideEffectPayloadOut } from "@/lib/notifications/publish-notification-side-effect";
import { NOTIFICATION_SOUND_ASSETS, NOTIFICATION_SOUND_EVENTS } from "@/lib/notifications/notification-sound-registry";
import {
  hydrateNotificationSoundSnapshotFromRows,
  resetNotificationSoundSsotSnapshotForTests,
} from "@/lib/notifications/notification-sound-resolver";

const sendApnsAlertImpl = vi.fn(async (_input: Record<string, unknown>) => ({
  status: "sent" as const,
  provider_response: { provider: "apns" },
}));
vi.mock("@/lib/push/dispatch/apns-sender-impl", () => ({
  sendApnsAlertImpl: (input: Record<string, unknown>) => sendApnsAlertImpl(input),
}));

const CUSTOM = "ADMIN-UP-91c2";

function target(appVersion: string | null) {
  return {
    id: "d",
    source: "user_devices",
    push_provider: "apns",
    push_token: "tok",
    platform: "ios",
    ...(appVersion ? { app_version: appVersion } : {}),
  } as never;
}

function out(partial: Partial<NotificationSideEffectPayloadOut> = {}): NotificationSideEffectPayloadOut {
  return {
    user_id: "u",
    notification_type: "marketing",
    title: "t",
    body: "b",
    link_url: null,
    link_url_absolute: null,
    occurred_at: "2026-12-03T00:00:00.000Z",
    meta: { event_key: "item_campaign_marketing", sound_asset_id: CUSTOM },
    ...partial,
  };
}

describe("3-2 sendApnsToTarget 맞춤 소리", () => {
  beforeEach(async () => {
    sendApnsAlertImpl.mockClear();
    process.env.APNS_KEY_P8 = "k";
    process.env.APNS_KEY_ID = "i";
    process.env.APNS_TEAM_ID = "t";
    process.env.APNS_BUNDLE_ID = "com.dibay.app";
    resetNotificationSoundSsotSnapshotForTests();
    await hydrateNotificationSoundSnapshotFromRows({
      assets: [
        ...NOTIFICATION_SOUND_ASSETS.map((a) => ({ ...a })),
        { ...NOTIFICATION_SOUND_ASSETS[0], id: CUSTOM, kind: "dibay_custom" as const, file_url: "https://cdn.test/b.mp3" },
      ],
      events: NOTIFICATION_SOUND_EVENTS.map((e) => ({ ...e })),
      mappings: [],
    });
  });
  afterEach(() => resetNotificationSoundSsotSnapshotForTests());

  it("빌드 80 + 맞춤 파일 → customSoundFile 전달·기록", async () => {
    const { sendApnsToTarget } = await import("@/lib/push/dispatch/apns-sender");
    const r = await sendApnsToTarget(target("1.3.2 (80)"), out(), {});
    expect(sendApnsAlertImpl.mock.calls[0]?.[0]?.customSoundFile).toBe(`dibay_n_${CUSTOM}.caf`);
    expect(r.provider_response?.ios_sound).toBe(`dibay_n_${CUSTOM}.caf`);
  });

  it("빌드 79 → 전달 안 함(기본음)", async () => {
    const { sendApnsToTarget } = await import("@/lib/push/dispatch/apns-sender");
    const r = await sendApnsToTarget(target("1.3.1 (79)"), out(), {});
    expect("customSoundFile" in (sendApnsAlertImpl.mock.calls[0]?.[0] ?? {})).toBe(false);
    expect(r.provider_response && "ios_sound" in r.provider_response).toBe(false);
  });

  it("부재중 통화 alert(빌드 80·맞춤 자산 meta) → 전달 안 함, 다른 인자도 지금과 같음", async () => {
    const { sendApnsToTarget } = await import("@/lib/push/dispatch/apns-sender");
    const callOut = out({
      notification_type: "community_messenger_missed_call",
      meta: { session_id: "s-1", room_id: "r-1", sound_asset_id: CUSTOM },
    });
    await sendApnsToTarget(target("1.3.2 (80)"), callOut, { call_push_kind: "missed_call", notification_event_id: "ev" });
    await sendApnsToTarget(target(null), callOut, { call_push_kind: "missed_call", notification_event_id: "ev" });
    const [withBuild, withoutBuild] = sendApnsAlertImpl.mock.calls.map((c) => c[0]);
    expect("customSoundFile" in (withBuild ?? {})).toBe(false);
    const strip = (v: Record<string, unknown> | undefined) => {
      const data = { ...((v?.data as Record<string, unknown>) ?? {}) };
      delete data.sentAt;
      return { ...v, data };
    };
    expect(strip(withBuild)).toEqual(strip(withoutBuild));
  });

  it("어드민 끔(silent) → 소리 이름 기록 안 함", async () => {
    const { sendApnsToTarget } = await import("@/lib/push/dispatch/apns-sender");
    const r = await sendApnsToTarget(
      target("1.3.2 (80)"),
      out({ meta: { event_key: "item_campaign_marketing", sound_asset_id: CUSTOM, push_sound_mode: "silent" } }),
      {}
    );
    expect(r.provider_response && "ios_sound" in r.provider_response).toBe(false);
  });
});
