/**
 * D-Q3 — 사용자 알림음·진동 끔을 일반 알림 푸시에 싣는다 (통화 푸시 제외).
 * resolver 계약상 playSound=false 이면 vibrate=false → 조합은 기본 · 진동 없음 · 무음 3가지.
 * - FCM data `soundMode` → Android 무음/무진동 채널 (`DibayNotificationChannelRegistry`)
 * - APNs `soundMode === "silent"` → `aps.sound` 생략
 * 3단계 3-1 (2026-12-03): 어드민 알림음 「소리 켜기」 끔(음원 = 무음 자산)도 같은 `silent` 로 싣는다 —
 * 설치된 앱이 이미 지원하는 값이라 새 빌드 없이 Android 무음 채널·iPhone 소리 생략. 통화 푸시는 호출부가 제외.
 */
import type { NotificationSideEffectPayloadOut } from "@/lib/notifications/publish-notification-side-effect";
import { SILENT_ASSET_ID } from "@/lib/notifications/notification-sound-types";

export type PushSoundMode = "silent" | "no_vibrate";

export const PUSH_SOUND_MODE_META_KEY = "push_sound_mode";

export function resolvePushSoundMode(
  decision: Readonly<{ playSound: boolean; vibrate: boolean }> | null | undefined
): PushSoundMode | null {
  if (!decision) return null;
  if (!decision.playSound) return "silent";
  if (!decision.vibrate) return "no_vibrate";
  return null;
}

export function isPushSoundMode(value: unknown): value is PushSoundMode {
  return value === "silent" || value === "no_vibrate";
}

/** 게이트를 먼저 거친 호출(관리자 캠페인·관리자 업무 알림)이 meta 로 넘긴 값. */
export function pushSoundModeFromMeta(out: NotificationSideEffectPayloadOut): PushSoundMode | null {
  const meta = out.meta && typeof out.meta === "object" ? (out.meta as Record<string, unknown>) : null;
  const mode = meta?.[PUSH_SOUND_MODE_META_KEY];
  return isPushSoundMode(mode) ? mode : null;
}

export function withPushSoundMode(
  out: NotificationSideEffectPayloadOut,
  mode: PushSoundMode | null
): NotificationSideEffectPayloadOut {
  if (!mode) return out;
  const meta = out.meta && typeof out.meta === "object" ? (out.meta as Record<string, unknown>) : {};
  return { ...out, meta: { ...meta, [PUSH_SOUND_MODE_META_KEY]: mode } };
}

/**
 * 3-1 — 어드민이 끈 항목(해석 결과 음원 = 무음 자산 `DIBAY-SND-000`)이면 "silent".
 * 소리 메타는 `enrichPushPayloadWithSoundSsotMeta`·캠페인 표시가 resolver 결과로 채운다.
 */
export const PUSH_SOUND_REQUIRED_META_KEY = "push_sound_required";

export function adminSilencedPushSoundMode(out: NotificationSideEffectPayloadOut): PushSoundMode | null {
  const meta = out.meta && typeof out.meta === "object" ? (out.meta as Record<string, unknown>) : null;
  // D-Q7 (Owner 2026-10-28): critical 관리자 업무 푸시는 필수 알림음 — 어드민 끔으로도 무음 처리하지 않는다.
  if (meta?.[PUSH_SOUND_REQUIRED_META_KEY] === true) return null;
  const assetId = meta?.sound_asset_id ?? meta?.soundAssetId;
  return typeof assetId === "string" && assetId.trim() === SILENT_ASSET_ID ? "silent" : null;
}

/** 둘 중 더 조용한 값 — 무음 > 진동 없음 > 그대로. */
export function strongerPushSoundMode(
  a: PushSoundMode | null,
  b: PushSoundMode | null
): PushSoundMode | null {
  if (a === "silent" || b === "silent") return "silent";
  if (a === "no_vibrate" || b === "no_vibrate") return "no_vibrate";
  return null;
}
