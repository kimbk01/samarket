/**
 * 알림 3단계 3-1 (2026-12-03) — 어드민 알림음 「소리 켜기」 끔(해석 음원 = 무음 자산) → 일반 알림만 soundMode silent.
 * 통화 푸시(수신·부재중)는 같은 값이 와도 payload 를 바꾸지 않는다. critical 관리자 업무(push_sound_required)는 소리 유지.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotificationSideEffectPayloadOut } from "@/lib/notifications/publish-notification-side-effect";

const loadActivePushTargets = vi.fn();
const sendFcmToTarget = vi.fn();
const gateDecision = { current: { sendPush: true, playSound: false, vibrate: false } };

vi.mock("@/lib/push/dispatch/load-active-push-targets", () => ({
  loadActivePushTargets: (...args: unknown[]) => loadActivePushTargets(...args),
  insertNotificationDelivery: vi.fn(async () => undefined),
  insertNotificationDeliveryDetailed: vi.fn(async () => ({ kind: "conflict" })),
  reclaimNotificationDeliveryForRetry: vi.fn(async () => ({ kind: "already_sent" })),
  isPermanentPushFailureResponse: () => false,
}));
vi.mock("@/lib/notifications/web-push-user-settings-gate", () => ({
  shouldSendWebPushForUser: vi.fn(
    async (
      _svc: unknown,
      _uid: unknown,
      _out: unknown,
      options?: { onDecision?: (d: typeof gateDecision.current) => void }
    ) => {
      options?.onDecision?.(gateDecision.current);
      return gateDecision.current.sendPush;
    }
  ),
}));
vi.mock("@/lib/push/dispatch/fcm-sender", () => ({
  sendFcmToTarget: (...args: unknown[]) => sendFcmToTarget(...args),
}));
vi.mock("@/lib/push/dispatch/apns-sender", () => ({
  sendApnsToTarget: vi.fn(),
  sendVoipApnsToTarget: vi.fn(),
}));
vi.mock("@/lib/push/dispatch/web-push-sender", () => ({
  isWebPushConfigured: () => false,
  sendWebPushToTarget: vi.fn(),
}));
vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: () => ({
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      insert: vi.fn().mockResolvedValue({ data: null, error: null }),
    })),
  }),
}));
vi.mock("@/lib/notifications/notification-sound-ssot-server-hydrate", () => ({
  ensureNotificationSoundSsotHydratedForServer: vi.fn(async () => undefined),
}));
vi.mock("@/lib/push/dispatch/push-sound-ssot-enrichment", () => ({
  enrichPushPayloadWithSoundSsotMeta: (o: NotificationSideEffectPayloadOut) => o,
}));
vi.mock("@/lib/push/dispatch/notification-delivery-safety-gate", () => ({
  evaluateNotificationDeliverySafety: vi.fn(async () => ({ allow: true })),
}));
vi.mock("@/lib/push/dispatch/deactivate-failed-token", () => ({
  deactivateFailedPushTarget: vi.fn(),
}));

function payload(partial: Partial<NotificationSideEffectPayloadOut> = {}): NotificationSideEffectPayloadOut {
  return {
    user_id: "user-1",
    notification_type: "chat",
    title: "t",
    body: "b",
    link_url: null,
    link_url_absolute: null,
    occurred_at: new Date().toISOString(),
    meta: { kind: "trade_chat" },
    ...partial,
  };
}

function sentMeta(): Record<string, unknown> | null {
  const sent = sendFcmToTarget.mock.calls[0]?.[1] as NotificationSideEffectPayloadOut | undefined;
  return (sent?.meta as Record<string, unknown> | null) ?? null;
}

describe("3-1 어드민 소리 끔 → 무음", () => {
  beforeEach(() => {
    process.env.PUSH_DISPATCH_ENABLED = "1";
    sendFcmToTarget.mockReset();
    sendFcmToTarget.mockResolvedValue({ status: "sent", provider_response: {} });
    loadActivePushTargets.mockReset();
    loadActivePushTargets.mockResolvedValue([
      { id: "dev-1", source: "user_devices", push_provider: "fcm", push_token: "token-abcdefg", device_id: "device-1", platform: "android" },
    ]);
  });

  it("회원 설정 켜짐 + 어드민 끔(무음 자산) → silent 로 싣고 기록", async () => {
    gateDecision.current = { sendPush: true, playSound: true, vibrate: true };
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    const r = await dispatchPushForUser(payload({ meta: { kind: "admin_notice", sound_asset_id: "DIBAY-SND-000" } }), {});
    expect(sentMeta()?.push_sound_mode).toBe("silent");
    expect(r.deliveries[0]?.provider_response?.push_sound_mode).toBe("silent");
  });

  it("회원 설정 진동만 끔(no_vibrate) + 어드민 끔 → 더 조용한 silent", async () => {
    gateDecision.current = { sendPush: true, playSound: true, vibrate: false };
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    await dispatchPushForUser(payload({ meta: { kind: "admin_notice", sound_asset_id: "DIBAY-SND-000" } }), {});
    expect(sentMeta()?.push_sound_mode).toBe("silent");
  });

  it("어드민 켜짐(다른 음원) → 바꾸지 않음", async () => {
    gateDecision.current = { sendPush: true, playSound: true, vibrate: true };
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    await dispatchPushForUser(payload({ meta: { kind: "admin_notice", sound_asset_id: "DIBAY-SND-001" } }), {});
    expect(sentMeta()).toEqual({ kind: "admin_notice", sound_asset_id: "DIBAY-SND-001" });
  });

  it("관리자 캠페인(skip_settings_gate) + 무음 자산 → silent", async () => {
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    await dispatchPushForUser(payload({ meta: { kind: "admin_notice", sound_asset_id: "DIBAY-SND-000" } }), {
      skip_settings_gate: true,
    });
    expect(sentMeta()?.push_sound_mode).toBe("silent");
  });

  it("critical 관리자 업무(push_sound_required) + 무음 자산 → 소리 유지(D-Q7)", async () => {
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    const r = await dispatchPushForUser(
      payload({ meta: { kind: "admin_work", sound_asset_id: "DIBAY-SND-000", push_sound_required: true } }),
      { skip_settings_gate: true }
    );
    expect(sentMeta()?.push_sound_mode).toBeUndefined();
    expect(r.deliveries[0]?.provider_response && "push_sound_mode" in r.deliveries[0].provider_response).toBe(false);
  });

  it("수신 통화 + 무음 자산 → payload 그대로(통화 불변)", async () => {
    const meta = { session_id: "s-1", sound_asset_id: "DIBAY-SND-000" };
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    const r = await dispatchPushForUser(payload({ notification_type: "community_messenger_incoming_call", meta }), {
      skip_settings_gate: true,
      call_push_kind: "incoming_call",
    });
    expect(sentMeta()).toEqual(meta);
    expect(r.deliveries[0]?.provider_response && "push_sound_mode" in r.deliveries[0].provider_response).toBe(false);
  });

  it("부재중 통화 + 무음 자산 → payload 그대로(통화 불변)", async () => {
    gateDecision.current = { sendPush: true, playSound: true, vibrate: true };
    const meta = { session_id: "s-2", sound_asset_id: "DIBAY-SND-000" };
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    await dispatchPushForUser(payload({ notification_type: "community_messenger_missed_call", meta }), {
      call_push_kind: "missed_call",
    });
    expect(sentMeta()).toEqual(meta);
  });
});

describe("3-1 순수 함수", () => {
  it("adminSilencedPushSoundMode · strongerPushSoundMode", async () => {
    const m = await import("@/lib/push/dispatch/push-sound-mode");
    expect(m.adminSilencedPushSoundMode(payload({ meta: { soundAssetId: "DIBAY-SND-000" } }))).toBe("silent");
    expect(m.adminSilencedPushSoundMode(payload({ meta: { sound_asset_id: "DIBAY-SND-002" } }))).toBeNull();
    expect(m.adminSilencedPushSoundMode(payload({ meta: null as unknown as Record<string, unknown> }))).toBeNull();
    expect(m.strongerPushSoundMode(null, null)).toBeNull();
    expect(m.strongerPushSoundMode("no_vibrate", null)).toBe("no_vibrate");
    expect(m.strongerPushSoundMode("no_vibrate", "silent")).toBe("silent");
    expect(m.strongerPushSoundMode(null, "silent")).toBe("silent");
  });
});

describe("3-2 어드민 끔 → 새 앱용 soundModeV2(소리 없음·진동 있음)", () => {
  beforeEach(() => {
    process.env.PUSH_DISPATCH_ENABLED = "1";
    sendFcmToTarget.mockReset();
    sendFcmToTarget.mockResolvedValue({ status: "sent", provider_response: {} });
    loadActivePushTargets.mockReset();
    loadActivePushTargets.mockResolvedValue([
      { id: "dev-1", source: "user_devices", push_provider: "fcm", push_token: "token-abcdefg", device_id: "device-1", platform: "android" },
    ]);
  });

  it("회원 설정 켜짐 + 어드민 끔 → silent + V2 silent_vibrate (기록 포함)", async () => {
    gateDecision.current = { sendPush: true, playSound: true, vibrate: true };
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    const r = await dispatchPushForUser(payload({ meta: { kind: "admin_notice", sound_asset_id: "DIBAY-SND-000" } }), {});
    expect(sentMeta()?.push_sound_mode).toBe("silent");
    expect(sentMeta()?.push_sound_mode_v2).toBe("silent_vibrate");
    expect(r.deliveries[0]?.provider_response?.push_sound_mode_v2).toBe("silent_vibrate");
  });

  it("회원 설정 진동 끔 + 어드민 끔 → silent 만(V2 없음 — 더 조용한 값)", async () => {
    gateDecision.current = { sendPush: true, playSound: true, vibrate: false };
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    await dispatchPushForUser(payload({ meta: { kind: "admin_notice", sound_asset_id: "DIBAY-SND-000" } }), {});
    expect(sentMeta()?.push_sound_mode).toBe("silent");
    expect(sentMeta()?.push_sound_mode_v2).toBeUndefined();
  });

  it("회원 설정 무음 + 어드민 끔 → silent 만(V2 없음)", async () => {
    gateDecision.current = { sendPush: true, playSound: false, vibrate: false };
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    await dispatchPushForUser(payload({ meta: { kind: "admin_notice", sound_asset_id: "DIBAY-SND-000" } }), {});
    expect(sentMeta()?.push_sound_mode).toBe("silent");
    expect(sentMeta()?.push_sound_mode_v2).toBeUndefined();
  });

  it("회원 설정 무음(어드민 켜짐) → silent 만(V2 없음)", async () => {
    gateDecision.current = { sendPush: true, playSound: false, vibrate: false };
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    await dispatchPushForUser(payload({ meta: { kind: "admin_notice", sound_asset_id: "DIBAY-SND-001" } }), {});
    expect(sentMeta()?.push_sound_mode).toBe("silent");
    expect(sentMeta()?.push_sound_mode_v2).toBeUndefined();
  });

  it("관리자 캠페인: 회원 무음 meta + 어드민 끔 → V2 없음 · 회원 meta 없음 + 어드민 끔 → V2", async () => {
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    await dispatchPushForUser(
      payload({ meta: { kind: "admin_notice", sound_asset_id: "DIBAY-SND-000", push_sound_mode: "silent" } }),
      { skip_settings_gate: true }
    );
    expect(sentMeta()?.push_sound_mode_v2).toBeUndefined();
    sendFcmToTarget.mockClear();
    await dispatchPushForUser(payload({ meta: { kind: "admin_notice", sound_asset_id: "DIBAY-SND-000" } }), {
      skip_settings_gate: true,
    });
    expect(sentMeta()?.push_sound_mode_v2).toBe("silent_vibrate");
  });

  it("critical 관리자 업무(push_sound_required) → V2 도 없음", async () => {
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    await dispatchPushForUser(
      payload({ meta: { kind: "admin_work", sound_asset_id: "DIBAY-SND-000", push_sound_required: true } }),
      { skip_settings_gate: true }
    );
    expect(sentMeta()?.push_sound_mode_v2).toBeUndefined();
  });

  it("수신 통화 + 무음 자산 → V2 없음·payload 그대로", async () => {
    const meta = { session_id: "s-9", sound_asset_id: "DIBAY-SND-000" };
    const { dispatchPushForUser } = await import("@/lib/push/dispatch/dispatch-push-for-user");
    const r = await dispatchPushForUser(payload({ notification_type: "community_messenger_incoming_call", meta }), {
      skip_settings_gate: true,
      call_push_kind: "incoming_call",
    });
    expect(sentMeta()).toEqual(meta);
    expect(r.deliveries[0]?.provider_response && "push_sound_mode_v2" in r.deliveries[0].provider_response).toBe(false);
  });
});
