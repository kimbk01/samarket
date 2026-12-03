/**
 * 알림 3단계 3-1 (2026-12-03) — 실제 resolver·enrichment·FCM data 연결: 어드민이 끈 항목 → 무음 자산 → soundMode silent.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  hydrateNotificationSoundSnapshotFromRows,
  invalidateNotificationSoundSsotCache,
} from "@/lib/notifications/notification-sound-resolver";
import { buildFcmDataFields } from "@/lib/push/dispatch/fcm-data-payload-contract";
import { buildApnsAlertBody } from "@/lib/push/dispatch/apns-sender-impl";
import { enrichPushPayloadWithSoundSsotMeta } from "@/lib/push/dispatch/push-sound-ssot-enrichment";
import { adminSilencedPushSoundMode, withPushSoundMode } from "@/lib/push/dispatch/push-sound-mode";
import type { NotificationSideEffectPayloadOut } from "@/lib/notifications/publish-notification-side-effect";

const out: NotificationSideEffectPayloadOut = {
  user_id: "user-1",
  notification_type: "admin_notice",
  title: "공지",
  body: "본문",
  link_url: "/",
  link_url_absolute: "https://example.com/",
  occurred_at: "2026-12-03T00:00:00.000Z",
  meta: { event_type: "admin_notice" },
};

async function seed(enabled: boolean, eventKey: string): Promise<void> {
  await hydrateNotificationSoundSnapshotFromRows({
    assets: [],
    events: [],
    mappings: [
      {
        event_key: eventKey,
        asset_id: "DIBAY-SND-001",
        use_device_default: false,
        volume: 1,
        repeat_count: 1,
        cooldown_seconds: 0,
        vibration_enabled: null,
        priority: null,
        enabled,
      },
    ],
  });
}

describe("3-1 어드민 끔 → 무음 연결", () => {
  afterEach(() => invalidateNotificationSoundSsotCache());

  it("끈 항목 → 무음 자산 → FCM soundMode silent · APNs 소리 없음", async () => {
    const key = String((enrichPushPayloadWithSoundSsotMeta(out).meta as Record<string, unknown>).event_key);
    await seed(false, key);
    const enriched = enrichPushPayloadWithSoundSsotMeta(out);
    expect((enriched.meta as Record<string, unknown>).sound_asset_id).toBe("DIBAY-SND-000");
    const mode = adminSilencedPushSoundMode(enriched);
    expect(mode).toBe("silent");
    const fields = buildFcmDataFields(withPushSoundMode(enriched, mode), undefined, {});
    expect(fields.soundMode).toBe("silent");
    const apns = buildApnsAlertBody({ title: "t", body: "b", data: fields }) as { aps: Record<string, unknown> };
    expect(apns.aps.sound).toBeUndefined();
  });

  it("켠 항목 → 무음 아님", async () => {
    const key = String((enrichPushPayloadWithSoundSsotMeta(out).meta as Record<string, unknown>).event_key);
    await seed(true, key);
    expect(adminSilencedPushSoundMode(enrichPushPayloadWithSoundSsotMeta(out))).toBeNull();
  });
});
