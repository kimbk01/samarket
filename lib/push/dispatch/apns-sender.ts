import type { NotificationSideEffectPayloadOut } from "@/lib/notifications/publish-notification-side-effect";
import { buildWebPushJsonPayload } from "@/lib/push/dispatch/build-web-push-json-payload";
import { resolveIosCustomNotificationSoundFile } from "@/lib/push/dispatch/ios-notification-custom-sound";
import {
  applyIosCustomCallRingToVoipData,
  resolveIosCustomCallRingFile,
} from "@/lib/notifications/ios-call-custom-ring";
import {
  isCallPush,
  resolveCallPushKindForProviderPolicy,
  type DispatchPushOptions,
  type PushTarget,
  type SendPushResult,
} from "@/lib/push/dispatch/push-payload-types";

function isApnsConfigured(): boolean {
  const key = process.env.APNS_KEY_P8?.trim();
  const keyId = process.env.APNS_KEY_ID?.trim();
  const teamId = process.env.APNS_TEAM_ID?.trim();
  return Boolean(key && keyId && teamId);
}

export function isApnsAlertConfigured(): boolean {
  return isApnsConfigured() && Boolean(process.env.APNS_BUNDLE_ID?.trim());
}

/**
 * APNS alert push — PR-3 full implementation.
 */
export async function sendApnsToTarget(
  target: PushTarget,
  out: NotificationSideEffectPayloadOut,
  opts?: DispatchPushOptions
): Promise<SendPushResult> {
  if (target.push_provider !== "apns") {
    return { status: "skipped", provider_response: { reason: "wrong_provider" } };
  }
  if (!isApnsAlertConfigured()) {
    return { status: "skipped", provider_response: { reason: "apns_not_configured" } };
  }

  try {
    const { sendApnsAlertImpl } = await import("@/lib/push/dispatch/apns-sender-impl");
    const payload = buildWebPushJsonPayload(out, opts);
    const isCall = isCallPush(out, opts);
    // 3-2: 새 iOS 빌드 + 맞춤 파일 + 통화 아님일 때만 맞춤 소리. 통화·부재중 alert 는 null → 지금 그대로.
    const customSoundFile = resolveIosCustomNotificationSoundFile({ out, isCall, appVersion: target.app_version });
    const result = await sendApnsAlertImpl({
      deviceToken: target.push_token,
      title: out.title,
      body: out.body ?? "",
      data: payload.data,
      // SRV-01: event-bound non-call alerts only (call alerts unchanged).
      collapseId: !isCall ? opts?.notification_event_id ?? null : null,
      apnsEnvironment: target.apns_environment ?? null,
      ...(customSoundFile ? { customSoundFile } : {}),
    });
    if (!customSoundFile || payload.data.soundMode === "silent") return result;
    return { ...result, provider_response: { ...(result.provider_response ?? {}), ios_sound: customSoundFile } };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { status: "failed", error_message: msg, provider_response: { provider: "apns" } };
  }
}

function isVoipApnsConfigured(): boolean {
  return Boolean(
    process.env.APNS_VOIP_KEY_P8?.trim() || process.env.APNS_KEY_P8?.trim()
  ) && Boolean(process.env.APNS_VOIP_TOPIC?.trim() || process.env.APNS_BUNDLE_ID?.trim());
}

export async function sendVoipApnsToTarget(
  target: PushTarget,
  out: NotificationSideEffectPayloadOut,
  opts?: DispatchPushOptions
): Promise<SendPushResult> {
  if (target.push_provider !== "voip_apns") {
    return { status: "skipped", provider_response: { reason: "wrong_provider" } };
  }
  if (!isVoipApnsConfigured()) {
    return { status: "skipped", provider_response: { reason: "voip_apns_not_configured" } };
  }
  // CONTRACT: never send VoIP without an explicit call kind — do not default to incoming_call.
  const callPushKind = resolveCallPushKindForProviderPolicy(out, opts);
  if (!callPushKind) {
    return { status: "skipped", provider_response: { reason: "voip_requires_call_push_kind" } };
  }

  try {
    const { sendVoipApnsImpl } = await import("@/lib/push/dispatch/voip-apns-sender-impl");
    const payload = buildWebPushJsonPayload(out, opts);
    // 4단계 C: iPhone 맞춤 통화 벨 — 기준 빌드 null(꺼짐)이면 null → data 는 같은 객체 그대로(payload 불변).
    const customRingFile = resolveIosCustomCallRingFile({ out, callPushKind, appVersion: target.app_version });
    return await sendVoipApnsImpl({
      deviceToken: target.push_token,
      data: applyIosCustomCallRingToVoipData(payload.data, customRingFile),
      callPushKind,
      apnsEnvironment: target.apns_environment ?? null,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { status: "failed", error_message: msg, provider_response: { provider: "voip_apns" } };
  }
}
