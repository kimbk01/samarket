/**
 * 4단계 재감사 — Android FCM 전송(sendFcmToTarget)만 수신 통화 `ringtone_volume` 을 싣는다(연결 고정).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationSideEffectPayloadOut } from "@/lib/notifications/publish-notification-side-effect";

const sendFcmMessageV1 = vi.fn(async (_input: { data: Record<string, string> }) => ({ status: "sent" as const, provider_response: {} }));
vi.mock("@/lib/push/dispatch/fcm-sender-impl", () => ({
  sendFcmMessageV1: (input: { data: Record<string, string> }) => sendFcmMessageV1(input),
}));

const incoming: NotificationSideEffectPayloadOut = {
  user_id: "u-1",
  notification_type: "community_messenger_incoming_call",
  title: "t",
  body: "b",
  link_url: null,
  link_url_absolute: null,
  occurred_at: "2026-12-03T00:00:00.000Z",
  meta: { session_id: "s-1", ringtone_policy: "custom", ringtone_volume: 0.7, event_key: "call_incoming_voice" },
};

describe("Android FCM 전송 — ringtone_volume", () => {
  beforeEach(() => sendFcmMessageV1.mockClear());

  it("수신 통화를 FCM 으로 보내면 data 에 ringtone_volume 이 실린다", async () => {
    const { sendFcmToTarget } = await import("@/lib/push/dispatch/fcm-sender");
    await sendFcmToTarget(
      { id: "d", source: "user_devices", push_provider: "fcm", push_token: "tok-abcdefg", device_id: "dev", platform: "android" } as never,
      incoming,
      { call_push_kind: "incoming_call" }
    );
    const data = sendFcmMessageV1.mock.calls[0]?.[0]?.data ?? {};
    expect(data.ringtone_volume).toBe("0.7");
  });
});
