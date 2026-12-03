/**
 * Call ringtone / ringback — normalized SSOT policy for Web · FCM · Android · iOS.
 * Authority: resolveNotificationSound (Admin Notification Sound SSOT).
 * DO NOT: treat URL-null as disabled; DO NOT: re-implement resolver per platform.
 */
import { eventKeyForCallKind } from "@/lib/notifications/notification-sound-event-map";
import {
  getNotificationSoundSsotSnapshotOrigin,
  resolveNotificationSound,
  resolveNotificationSoundFromSnapshot,
  type NotificationSoundSsotSnapshot,
} from "@/lib/notifications/notification-sound-resolver";
import type {
  ResolveNotificationSoundContext,
  ResolvedNotificationSound,
} from "@/lib/notifications/notification-sound-types";

export const CALL_TONE_EVENT_KEYS = [
  "call_incoming_voice",
  "call_incoming_video",
  "call_outgoing_voice",
  "call_outgoing_video",
] as const;

export type CallToneEventKey = (typeof CALL_TONE_EVENT_KEYS)[number];

export const CALL_SIGNAL_EVENT_KEYS = ["call_missed", "call_ended", "call_rejected"] as const;

export type CallSignalEventKey = (typeof CALL_SIGNAL_EVENT_KEYS)[number];

export type CallSoundMode = "custom" | "default" | "silent";

/**
 * 어드민 알림음 4단계 (docs/audit/admin-notifications-stage4-call-ring-design-2026-12-03.md 결정표) — 통화 벨 볼륨.
 * - 하한 20%: 0% 면 벨이 안 들려 통화를 놓친다.
 * - 기준: 어드민 SSOT `notification_sound_mappings.volume`. 어드민 데이터를 아직 못 받았으면(레지스트리 스냅샷) 옛 표
 *   `admin_messenger_call_sound_settings.incoming_ringtone_volume`, 그것도 없으면 지금 기본값 0.72.
 */
export const CALL_RING_VOLUME_MIN = 0.2;
export const CALL_RING_VOLUME_MAX = 1;
/** 옛 웹 기본값(`call-feedback-sound.ts` 이전 코드) — 옛 표 값도 없을 때만. */
export const CALL_RING_LEGACY_DEFAULT_VOLUME = 0.72;

/** 숫자면 0.2~1 로 고정, 숫자가 아니면 null. */
export function clampCallRingVolume(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.min(CALL_RING_VOLUME_MAX, Math.max(CALL_RING_VOLUME_MIN, value));
}

/** volume 출처 — admin = 어드민 DB 스냅샷 적용됨, registry = 아직 기본 레지스트리(행 없음과 같음). */
export type CallSoundVolumeSource = "admin" | "registry";

export type ResolvedCallSoundPolicy = {
  eventKey: string;
  enabled: boolean;
  mode: CallSoundMode;
  webUrl: string | null;
  androidUrl: string | null;
  iosSoundName: string | null;
  updatedAt: string | null;
  assetId: string | null;
  /** SSOT mapping volume, 0.2~1 로 고정 (4단계). */
  volume: number;
  volumeSource: CallSoundVolumeSource;
};

export type CallSoundToneKind = "voice" | "video";
export type CallSoundToneMode = "incoming" | "outgoing";

const TONE_KEY_SET = new Set<string>(CALL_TONE_EVENT_KEYS);

export function isCallToneEventKey(eventKey: string): eventKey is CallToneEventKey {
  return TONE_KEY_SET.has(eventKey.trim());
}

export function callToneEventKeyFor(
  kind: CallSoundToneKind,
  mode: CallSoundToneMode
): CallToneEventKey {
  return eventKeyForCallKind(kind, mode) as CallToneEventKey;
}

function trimOrNull(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t.length > 0 ? t : null;
}

/**
 * iOS CallKit / APNs: registry uses literal "default" for system sound.
 * Only non-empty, non-"default" names count as custom bundle filenames.
 */
export function resolveIosCustomSoundName(iosSoundName: string | null | undefined): string | null {
  const name = trimOrNull(iosSoundName);
  if (!name) return null;
  if (name.toLowerCase() === "default") return null;
  return name;
}

function policyFromResolved(
  resolved: ResolvedNotificationSound,
  updatedAt: string | null,
  volumeSource: CallSoundVolumeSource
): ResolvedCallSoundPolicy {
  const eventKey = resolved.eventKey;
  const volume = clampCallRingVolume(resolved.volume) ?? CALL_RING_VOLUME_MAX;
  if (!resolved.enabled || resolved.kind === "silent") {
    return {
      eventKey,
      enabled: false,
      mode: "silent",
      webUrl: null,
      androidUrl: null,
      iosSoundName: null,
      updatedAt,
      assetId: resolved.assetId ?? null,
      volume,
      volumeSource,
    };
  }

  const webUrl = trimOrNull(resolved.webUrl);
  const iosCustom = resolveIosCustomSoundName(resolved.iosSoundName);
  const mode: CallSoundMode = webUrl || iosCustom ? "custom" : "default";

  return {
    eventKey,
    enabled: true,
    mode,
    webUrl,
    androidUrl: webUrl,
    iosSoundName: iosCustom,
    updatedAt,
    assetId: resolved.assetId ?? null,
    volume,
    volumeSource,
  };
}

export function resolveCallSoundPolicy(
  eventKey: string,
  context: ResolveNotificationSoundContext = {},
  opts?: { updatedAt?: string | null; snapshot?: NotificationSoundSsotSnapshot }
): ResolvedCallSoundPolicy {
  const key = eventKey.trim();
  const resolved = opts?.snapshot
    ? resolveNotificationSoundFromSnapshot(key, context, opts.snapshot)
    : resolveNotificationSound(key, context);
  // 명시 스냅샷은 호출부가 넘긴 어드민 데이터로 본다. 캐시 스냅샷은 hydrate 여부로 판정(레지스트리 = 어드민 행 없음).
  const volumeSource: CallSoundVolumeSource =
    opts?.snapshot || getNotificationSoundSsotSnapshotOrigin() === "hydrated" ? "admin" : "registry";
  return policyFromResolved(resolved, opts?.updatedAt ?? null, volumeSource);
}

/**
 * 수신 벨 볼륨(웹 HTMLAudio · Android `ringtone_volume`) — 어드민 SSOT 값, 어드민 데이터가 없으면 옛 표 값, 둘 다 없으면 0.72.
 * 결과는 항상 0.2~1.
 */
export function resolveIncomingCallRingVolume(
  policy: Pick<ResolvedCallSoundPolicy, "volume" | "volumeSource">,
  legacyIncomingRingtoneVolume: unknown
): number {
  if (policy.volumeSource === "admin") {
    return clampCallRingVolume(policy.volume) ?? CALL_RING_VOLUME_MAX;
  }
  return clampCallRingVolume(legacyIncomingRingtoneVolume) ?? CALL_RING_LEGACY_DEFAULT_VOLUME;
}

export function resolveCallToneSoundPolicy(
  kind: CallSoundToneKind,
  mode: CallSoundToneMode,
  context: ResolveNotificationSoundContext = {},
  opts?: { updatedAt?: string | null; snapshot?: NotificationSoundSsotSnapshot }
): ResolvedCallSoundPolicy {
  return resolveCallSoundPolicy(callToneEventKeyFor(kind, mode), context, opts);
}

/** Serialize for FCM / native config — no secrets; URLs may be public CDN. */
export function serializeCallSoundPolicyForNative(policy: ResolvedCallSoundPolicy): {
  event_key: string;
  enabled: boolean;
  mode: CallSoundMode;
  ringtone_policy: CallSoundMode;
  url: string | null;
  ios_sound_name: string | null;
  asset_id: string | null;
  updated_at: string | null;
} {
  return {
    event_key: policy.eventKey,
    enabled: policy.enabled,
    mode: policy.mode,
    ringtone_policy: policy.mode,
    url: policy.androidUrl ?? policy.webUrl,
    ios_sound_name: policy.iosSoundName,
    asset_id: policy.assetId,
    updated_at: policy.updatedAt,
  };
}
