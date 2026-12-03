/**
 * 알림 3단계 3-2 (2026-12-03) — iPhone 일반 알림 맞춤 소리 (설계 docs/audit/admin-notifications-stage3-design-2026-12-03.md C).
 *
 * 새 iOS 앱(`NotificationSoundBridgePlugin.swift`)이 어드민 맞춤 음원을 `Library/Sounds/dibay_n_<assetId>.caf` 로 받아 둔다.
 * 서버는 아래가 모두 맞을 때만 `aps.sound` 에 그 파일 이름을 넣고, 아니면 지금 그대로("default", 무음이면 생략):
 * - 통화(수신·부재중·취소 등)가 아닌 일반 알림
 * - 대상 기기 iOS 빌드 번호 ≥ IOS_CUSTOM_NOTIFICATION_SOUND_MIN_BUILD (구 앱에는 파일이 없다)
 * - 해석 음원(meta `sound_asset_id`)이 맞춤 파일(`dibay_custom`)
 * 파일이 아직 없으면 iOS 가 기본음을 낸다(Apple 동작 — 실기 확인 항목).
 * 통화 파일 `lib/community-messenger/call-waiting-capability.ts` 의 빌드 파싱은 참고만 하고 손대지 않는다(통화 경계).
 * 되돌리기: 기준 빌드를 올리면 서버만으로 꺼진다(앱 재배포 불필요).
 */
import { isIosPlayableSoundUrl } from "@/lib/notifications/ios-playable-sound-url";
import type { NotificationSideEffectPayloadOut } from "@/lib/notifications/publish-notification-side-effect";
import { getNotificationSoundSsotSnapshot } from "@/lib/notifications/notification-sound-resolver";
import type { NotificationSoundSsotSnapshot } from "@/lib/notifications/notification-sound-resolver";

/** iOS 맞춤 알림음을 지원하는 첫 빌드(다음 출시 빌드 · 2026-12-03 현재 출시 79). 기준값은 이 상수 하나. */
export const IOS_CUSTOM_NOTIFICATION_SOUND_MIN_BUILD = 80;

/** iOS 알림 전용 파일 접두 — 통화 벨 파일과 이름을 나눈다. Swift `NotificationSoundBridgePlugin.filePrefix` 와 같은 값. */
export const IOS_NOTIFICATION_SOUND_FILE_PREFIX = "dibay_n_";

/** "1.3.1 (79)" → 79. 형식이 다르면 null. */
export function parseNotificationAppBuildNumber(appVersion: string | null | undefined): number | null {
  const m = /\((\d+)\)\s*$/.exec(String(appVersion ?? "").trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/**
 * 접두 + assetId → `<prefix><assetId>.caf`. 영문·숫자·`_`·`-` 밖 문자는 `_` (Swift `fileName(forAssetId:prefix:)` 와 같은 규칙).
 * 알림(`dibay_n_`)·통화 벨(`dibay_c_`, 4단계) 공용.
 */
export function iosSoundFileNameWithPrefix(prefix: string, assetId: string): string | null {
  const id = assetId.trim();
  if (!id) return null;
  return `${prefix}${id.replace(/[^A-Za-z0-9_-]/g, "_")}.caf`;
}

/** assetId → `dibay_n_<assetId>.caf`. */
export function iosNotificationSoundFileName(assetId: string): string | null {
  return iosSoundFileNameWithPrefix(IOS_NOTIFICATION_SOUND_FILE_PREFIX, assetId);
}

export function iosBuildSupportsCustomNotificationSound(appVersion: string | null | undefined): boolean {
  const build = parseNotificationAppBuildNumber(appVersion);
  return build != null && build >= IOS_CUSTOM_NOTIFICATION_SOUND_MIN_BUILD;
}

/**
 * 이 iPhone 알림에 쓸 맞춤 소리 파일 이름 — 조건이 하나라도 안 맞으면 null(= 지금 그대로).
 * `isCall` 은 호출부가 `isCallPush` 로 넘긴다(통화는 항상 null).
 */
export function resolveIosCustomNotificationSoundFile(input: {
  out: NotificationSideEffectPayloadOut;
  isCall: boolean;
  appVersion: string | null | undefined;
  snapshot?: NotificationSoundSsotSnapshot;
}): string | null {
  if (input.isCall) return null;
  if (!iosBuildSupportsCustomNotificationSound(input.appVersion)) return null;
  const meta = input.out.meta && typeof input.out.meta === "object" ? (input.out.meta as Record<string, unknown>) : null;
  const raw = meta?.sound_asset_id ?? meta?.soundAssetId;
  const assetId = typeof raw === "string" ? raw.trim() : "";
  if (!assetId) return null;
  const snapshot = input.snapshot ?? getNotificationSoundSsotSnapshot();
  const asset = snapshot.assets.get(assetId);
  if (asset?.kind !== "dibay_custom") return null;
  // 3-2 재감사: iPhone 이 변환할 수 없는 형식(ogg·webm)·주소 없는 음원은 지정하지 않는다(웹 동기화도 받지 않음).
  if (!isIosPlayableSoundUrl(asset.file_url ?? asset.file_path)) return null;
  return iosNotificationSoundFileName(assetId);
}
