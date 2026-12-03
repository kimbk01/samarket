/**
 * 어드민 알림음 4단계 B·C — 푸시 payload 계약.
 * - Android FCM 수신 통화(incoming_call)에만 `ringtone_volume`(0.2~1).
 * - 다른 통화 푸시(취소·거절·종료·부재중·다른 기기 받음)·일반 알림·VoIP·웹 푸시는 지금과 같다(한 바이트도 안 바뀜).
 * - iPhone 맞춤 벨: 기준 빌드 null(지금) → VoIP data 불변, 켜면 조건부로 `dibay_c_<asset>.caf`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationSideEffectPayloadOut } from "@/lib/notifications/publish-notification-side-effect";
import {
  buildRegistrySnapshot,
  hydrateNotificationSoundSnapshotFromRows,
  resetNotificationSoundSsotSnapshotForTests,
  type NotificationSoundSsotSnapshot,
} from "@/lib/notifications/notification-sound-resolver";
import { buildFcmDataFields } from "@/lib/push/dispatch/fcm-data-payload-contract";
import { enrichPushPayloadWithSoundSsotMeta } from "@/lib/push/dispatch/push-sound-ssot-enrichment";
import type { DispatchPushOptions } from "@/lib/push/dispatch/push-payload-types";
import {
  IOS_CUSTOM_CALL_RING_MIN_BUILD,
  applyIosCustomCallRingToVoipData,
  iosCallRingFileName,
  resolveIosCustomCallRingFile,
} from "@/lib/notifications/ios-call-custom-ring";
import type { NotificationSoundAssetRow, NotificationSoundMappingRow } from "@/lib/notifications/notification-sound-types";

const CUSTOM_ASSET: NotificationSoundAssetRow = {
  id: "DIBAY-SND-901234",
  label: "ring.mp3",
  kind: "dibay_custom",
  domain: "call_voice",
  file_path: null,
  file_url: "https://cdn.example.com/ring.mp3",
  ios_sound_name: null,
  android_channel_base: "dibay_calls_incoming",
  legacy_source: null,
  enabled: true,
};

function callMapping(eventKey: string, extra?: Partial<NotificationSoundMappingRow>): NotificationSoundMappingRow {
  const base = buildRegistrySnapshot().mappings.get(eventKey)!;
  return { ...base, asset_id: CUSTOM_ASSET.id, volume: 0.4, ...extra };
}

async function hydrateCallRows(extra?: Partial<NotificationSoundMappingRow>, asset = CUSTOM_ASSET): Promise<void> {
  await hydrateNotificationSoundSnapshotFromRows({
    assets: [asset],
    mappings: [callMapping("call_incoming_voice", extra), callMapping("call_incoming_video", extra)],
  });
}

function incomingOut(kind: "voice" | "video" = "voice"): NotificationSideEffectPayloadOut {
  return {
    user_id: "user-1",
    notification_type: "community_messenger_incoming_call",
    title: "Caller",
    body: "Incoming",
    link_url: "/",
    link_url_absolute: "https://example.com/",
    occurred_at: "2026-12-03T00:00:00.000Z",
    meta: { session_id: "sess-1", caller_id: "caller-1", caller_name: "A", kind, room_id: "room-1" },
  };
}

function base(out: NotificationSideEffectPayloadOut): Record<string, unknown> {
  return { title: out.title, body: out.body, url: "https://example.com/", tag: "t", notification_type: out.notification_type };
}

function fcm(out: NotificationSideEffectPayloadOut, opts: DispatchPushOptions | undefined, androidFcm: boolean) {
  const enriched = enrichPushPayloadWithSoundSsotMeta(out, opts);
  const fields = buildFcmDataFields(enriched, opts, base(enriched), androidFcm ? { androidFcm: true } : undefined);
  // sentAt 은 호출 시각 — 비교에서 뺀다.
  delete fields.sentAt;
  return fields;
}

describe("stage4 B — FCM ringtone_volume (incoming_call 만)", () => {
  beforeEach(() => resetNotificationSoundSsotSnapshotForTests());
  afterEach(() => resetNotificationSoundSsotSnapshotForTests());

  it("Android FCM 수신 통화에 어드민 볼륨을 싣는다", async () => {
    await hydrateCallRows();
    const fields = fcm(incomingOut(), { call_push_kind: "incoming_call" }, true);
    expect(fields.ringtone_volume).toBe("0.4");
    expect(fields.ringtone_policy).toBe("custom");
  });

  it("영상 수신도 같은 규칙", async () => {
    await hydrateCallRows({ volume: 0.85 });
    const fields = fcm(incomingOut("video"), { call_push_kind: "incoming_call" }, true);
    expect(fields.ringtone_volume).toBe("0.85");
  });

  it("어드민 값이 하한 아래여도 0.2 로 보낸다", async () => {
    await hydrateCallRows({ volume: 0.05 });
    expect(fcm(incomingOut(), { call_push_kind: "incoming_call" }, true).ringtone_volume).toBe("0.2");
  });

  it("무음(꺼짐)이면 필드 없음", async () => {
    await hydrateCallRows({ enabled: false });
    const fields = fcm(incomingOut(), { call_push_kind: "incoming_call" }, true);
    expect(fields.ringtone_policy).toBe("silent");
    expect("ringtone_volume" in fields).toBe(false);
  });

  it("어드민 데이터 없음(레지스트리) → 필드 없음 = Android 1.0 지금 그대로", () => {
    const fields = fcm(incomingOut(), { call_push_kind: "incoming_call" }, true);
    expect("ringtone_volume" in fields).toBe(false);
  });

  it("FCM 이 아닌 전송(VoIP·웹 푸시 공용 빌더 기본값)은 수신 통화에도 필드 없음 — androidFcm 빼면 예전과 같다", async () => {
    await hydrateCallRows();
    const withFcm = fcm(incomingOut(), { call_push_kind: "incoming_call" }, true);
    const other = fcm(incomingOut(), { call_push_kind: "incoming_call" }, false);
    expect("ringtone_volume" in other).toBe(false);
    const { ringtone_volume: _v, ...rest } = withFcm;
    expect(rest).toEqual(other);
  });

  it.each([
    // 실제 발송 타입(send-community-messenger-call-canceled-push · …-answered-elsewhere-push)과 같게.
    ["call_canceled", "community_messenger_call_canceled"],
    ["call_rejected", "community_messenger_call_canceled"],
    ["call_ended", "community_messenger_call_canceled"],
    ["call_answered_elsewhere", "community_messenger_call_canceled"],
    ["missed_call", "community_messenger_missed_call"],
  ] as const)("다른 통화 푸시(%s)는 androidFcm 이어도 한 바이트도 안 바뀐다", async (kind, notificationType) => {
    await hydrateCallRows();
    const out: NotificationSideEffectPayloadOut = { ...incomingOut(), notification_type: notificationType };
    const opts = { call_push_kind: kind } as DispatchPushOptions;
    const a = fcm(out, opts, true);
    const b = fcm(out, opts, false);
    expect("ringtone_volume" in a).toBe(false);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("일반 알림은 androidFcm 이어도 한 바이트도 안 바뀐다", async () => {
    await hydrateCallRows();
    const out: NotificationSideEffectPayloadOut = {
      user_id: "user-1",
      notification_type: "chat",
      title: "T",
      body: "B",
      link_url: "/chats/1",
      link_url_absolute: "https://example.com/chats/1",
      occurred_at: "2026-12-03T00:00:00.000Z",
      meta: { room_id: "r1", kind: "trade_chat" },
    };
    const a = fcm(out, undefined, true);
    const b = fcm(out, undefined, false);
    expect("ringtone_volume" in a).toBe(false);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("meta 에 이상한 ringtone_volume 이 있어도 0.2~1 밖이면 싣지 않는다", () => {
    const out = { ...incomingOut(), meta: { ...incomingOut().meta, ringtone_volume: 5, event_key: "call_incoming_voice" } };
    const fields = buildFcmDataFields(out, { call_push_kind: "incoming_call" }, base(out), { androidFcm: true });
    expect("ringtone_volume" in fields).toBe(false);
  });
});

describe("stage4 C — iPhone 맞춤 통화 벨 (VoIP)", () => {
  let snapshot: NotificationSoundSsotSnapshot;
  beforeEach(async () => {
    resetNotificationSoundSsotSnapshotForTests();
    snapshot = await hydrateNotificationSoundSnapshotFromRows({
      assets: [CUSTOM_ASSET],
      mappings: [callMapping("call_incoming_voice")],
    });
  });
  afterEach(() => resetNotificationSoundSsotSnapshotForTests());

  function enrichedIncoming() {
    return enrichPushPayloadWithSoundSsotMeta(incomingOut(), { call_push_kind: "incoming_call" });
  }

  it("지금 기준 빌드는 null(꺼짐)", () => {
    expect(IOS_CUSTOM_CALL_RING_MIN_BUILD).toBeNull();
  });

  it("꺼짐(null)이면 모든 조건이 맞아도 null → VoIP data 같은 객체 그대로", () => {
    const ring = resolveIosCustomCallRingFile({
      out: enrichedIncoming(),
      callPushKind: "incoming_call",
      appVersion: "1.3.2 (999)",
      snapshot,
    });
    expect(ring).toBeNull();
    const data = { a: 1, sound: "default" };
    expect(applyIosCustomCallRingToVoipData(data, ring)).toBe(data);
  });

  it("켜면(기준 81) 새 빌드·맞춤 파일·재생 가능 형식에서만 dibay_c_<asset>.caf", () => {
    const ring = resolveIosCustomCallRingFile({
      out: enrichedIncoming(),
      callPushKind: "incoming_call",
      appVersion: "1.3.2 (81)",
      snapshot,
      minBuild: 81,
    });
    expect(ring).toBe("dibay_c_DIBAY-SND-901234.caf");
    expect(ring).toBe(iosCallRingFileName(CUSTOM_ASSET.id));
    expect(applyIosCustomCallRingToVoipData({ sound: "default" }, ring)).toEqual({
      sound: ring,
      ios_sound_name: ring,
    });
  });

  it("켜도 구 빌드·다른 통화 종류·무음·ogg·기기 기본음이면 null", async () => {
    const common = { snapshot, minBuild: 81 } as const;
    expect(
      resolveIosCustomCallRingFile({ ...common, out: enrichedIncoming(), callPushKind: "incoming_call", appVersion: "1.3.2 (80)" })
    ).toBeNull();
    expect(
      resolveIosCustomCallRingFile({ ...common, out: enrichedIncoming(), callPushKind: "incoming_call", appVersion: null })
    ).toBeNull();
    for (const kind of ["call_canceled", "call_rejected", "call_ended", "missed_call", "call_answered_elsewhere"]) {
      expect(
        resolveIosCustomCallRingFile({ ...common, out: enrichedIncoming(), callPushKind: kind, appVersion: "1.3.2 (81)" })
      ).toBeNull();
    }
    const silentOut = { ...enrichedIncoming(), meta: { ...enrichedIncoming().meta, ringtone_policy: "silent" } };
    expect(
      resolveIosCustomCallRingFile({ ...common, out: silentOut, callPushKind: "incoming_call", appVersion: "1.3.2 (81)" })
    ).toBeNull();

    const oggSnap = await hydrateNotificationSoundSnapshotFromRows({
      assets: [{ ...CUSTOM_ASSET, file_url: "https://cdn.example.com/ring.ogg" }],
      mappings: [callMapping("call_incoming_voice")],
    });
    expect(
      resolveIosCustomCallRingFile({ out: enrichedIncoming(), callPushKind: "incoming_call", appVersion: "1.3.2 (81)", snapshot: oggSnap, minBuild: 81 })
    ).toBeNull();

    const deviceSnap = await hydrateNotificationSoundSnapshotFromRows({
      assets: [CUSTOM_ASSET],
      mappings: [callMapping("call_incoming_voice", { use_device_default: true })],
    });
    expect(
      resolveIosCustomCallRingFile({ out: enrichedIncoming(), callPushKind: "incoming_call", appVersion: "1.3.2 (81)", snapshot: deviceSnap, minBuild: 81 })
    ).toBeNull();
  });
});

describe("stage4 C — sendVoipApnsToTarget payload 불변(기준 null)", () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.APNS_KEY_P8 = "dummy";
    process.env.APNS_KEY_ID = "KEYID";
    process.env.APNS_TEAM_ID = "TEAMID";
    process.env.APNS_VOIP_TOPIC = "com.dibay.app.voip";
  });

  it.each(["incoming_call", "call_canceled", "call_rejected", "call_ended", "missed_call"] as const)(
    "%s: VoIP 로 보내는 data 는 공용 빌더 결과와 똑같다(ringtone_volume·dibay_c_ 없음)",
    async (kind) => {
      vi.doMock("@/lib/push/dispatch/voip-apns-sender-impl", () => ({
        sendVoipApnsImpl: vi.fn(async () => ({ status: "sent" as const, provider_response: { provider: "voip_apns" } })),
      }));
      const resolver = await import("@/lib/notifications/notification-sound-resolver");
      await resolver.hydrateNotificationSoundSnapshotFromRows({
        assets: [CUSTOM_ASSET],
        mappings: [callMapping("call_incoming_voice")],
      });
      const { enrichPushPayloadWithSoundSsotMeta: enrich } = await import("@/lib/push/dispatch/push-sound-ssot-enrichment");
      const { buildWebPushJsonPayload } = await import("@/lib/push/dispatch/build-web-push-json-payload");
      const { sendVoipApnsToTarget } = await import("@/lib/push/dispatch/apns-sender");
      const { sendVoipApnsImpl } = await import("@/lib/push/dispatch/voip-apns-sender-impl");
      const opts = { call_push_kind: kind } as DispatchPushOptions;
      const out = enrich(incomingOut(), opts);
      await sendVoipApnsToTarget(
        {
          id: "dev-1",
          push_token: "voip-token",
          push_provider: "voip_apns",
          source: "user_devices",
          platform: "ios",
          device_id: "dev-1",
          environment: "production",
          app_version: "1.3.2 (999)",
        },
        out,
        opts
      );
      const sent = vi.mocked(sendVoipApnsImpl).mock.calls[0]?.[0]?.data as Record<string, unknown>;
      const expected = buildWebPushJsonPayload(out, opts).data;
      delete sent.sentAt;
      delete expected.sentAt;
      expect(JSON.stringify(sent)).toBe(JSON.stringify(expected));
      expect("ringtone_volume" in sent).toBe(false);
      expect(JSON.stringify(sent)).not.toContain("dibay_c_");
      vi.doUnmock("@/lib/push/dispatch/voip-apns-sender-impl");
    }
  );
});
