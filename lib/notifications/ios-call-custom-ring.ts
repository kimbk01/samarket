/**
 * 어드민 알림음 4단계 C (docs/audit/admin-notifications-stage4-call-ring-design-2026-12-03.md 2-C) — iPhone 맞춤 통화 벨.
 *
 * - 새 iOS 앱(`NotificationSoundBridgePlugin.syncCallRingSounds`)이 어드민 맞춤 수신 벨 음원을
 *   `Library/Sounds/dibay_c_<assetId>.caf` 로 받아 두고, 서버는 VoIP 발송에서 조건이 모두 맞을 때만
 *   `sound`·`ios_sound_name` 을 그 파일 이름으로 바꾼다(CallKitProvider 가 이미 통화마다 그 이름을 ringtoneSound 로 쓴다).
 * - **지금은 꺼짐**: CallKit `ringtoneSound` 가 `Library/Sounds` 파일로 울리는지 실기 검증 전이다(Apple 문서는 「앱 번들」).
 *   기준 빌드 `IOS_CUSTOM_CALL_RING_MIN_BUILD = null` → 서버 VoIP payload·웹 동기화 모두 지금 그대로.
 *   실기 검증 통과 뒤 이 상수 하나를 빌드 번호로 바꾸면 켜지고, null 로 되돌리면 서버만으로 꺼진다.
 * - 접두 `dibay_c_` = 통화 벨 전용(알림 `dibay_n_` 과 서로 지우지 않음). 대상은 `call_incoming_*` 만.
 * - 파일 이름 규칙·빌드 파싱·iPhone 재생 가능 형식은 3-2 공용 함수를 그대로 쓴다(중복 구현 없음).
 */
import { resolveCallSoundPolicy } from "@/lib/notifications/call-sound-policy";
import { isIosPlayableSoundUrl } from "@/lib/notifications/ios-playable-sound-url";
import {
  getNotificationSoundSsotSnapshot,
  type NotificationSoundSsotSnapshot,
} from "@/lib/notifications/notification-sound-resolver";
import type { NotificationSideEffectPayloadOut } from "@/lib/notifications/publish-notification-side-effect";
import {
  iosSoundFileNameWithPrefix,
  parseNotificationAppBuildNumber,
} from "@/lib/push/dispatch/ios-notification-custom-sound";

/**
 * iOS 맞춤 통화 벨을 켜는 첫 빌드. **null = 꺼짐**(실기 검증 전 — 2026-12-03).
 * 켤 때: CallKit 이 `Library/Sounds/dibay_c_*.caf` 로 울리는지 실기 PASS 후, 그 기능이 들어간 첫 빌드 번호로 바꾼다.
 */
export const IOS_CUSTOM_CALL_RING_MIN_BUILD: number | null = null;

/** iOS 통화 벨 파일 접두 — Swift `NotificationSoundBridgePlugin.callFilePrefix` 와 같은 값. */
export const IOS_CALL_RING_FILE_PREFIX = "dibay_c_";

/** 맞춤 벨 대상 이벤트 — 통화 수신만(발신 연결음·부재중·종료 신호 제외). */
export const IOS_CALL_RING_EVENT_KEYS = ["call_incoming_voice", "call_incoming_video"] as const;

const CALL_RING_EVENT_SET: ReadonlySet<string> = new Set(IOS_CALL_RING_EVENT_KEYS);

export function isIosCallRingEventKey(eventKey: string): boolean {
  return CALL_RING_EVENT_SET.has(eventKey.trim());
}

export function isIosCustomCallRingEnabled(minBuild: number | null = IOS_CUSTOM_CALL_RING_MIN_BUILD): boolean {
  return minBuild != null;
}

/** assetId → `dibay_c_<assetId>.caf`. */
export function iosCallRingFileName(assetId: string): string | null {
  return iosSoundFileNameWithPrefix(IOS_CALL_RING_FILE_PREFIX, assetId);
}

export type IosCallRingAsset = { eventKey: string; assetId: string; url: string; fileName: string };

/**
 * 이 수신 이벤트에 쓸 맞춤 벨 음원 — 켜짐·맞춤 파일(`dibay_custom`)·iPhone 재생 가능 형식일 때만, 아니면 null(시스템 벨 그대로).
 * 기기 기본음·꺼짐(무음)·DIBAY 기본음은 null.
 */
export function iosCallRingAssetForEvent(
  eventKey: string,
  snapshot: NotificationSoundSsotSnapshot = getNotificationSoundSsotSnapshot()
): IosCallRingAsset | null {
  const key = eventKey.trim();
  if (!isIosCallRingEventKey(key)) return null;
  const policy = resolveCallSoundPolicy(key, { platform: "ios" }, { snapshot });
  if (!policy.enabled || policy.mode === "silent" || !policy.assetId) return null;
  const asset = snapshot.assets.get(policy.assetId);
  if (asset?.kind !== "dibay_custom") return null;
  const url = String(asset.file_url ?? asset.file_path ?? "").trim();
  if (!isIosPlayableSoundUrl(url)) return null;
  const fileName = iosCallRingFileName(policy.assetId);
  if (!fileName) return null;
  return { eventKey: key, assetId: policy.assetId, url, fileName };
}

/**
 * VoIP 발송용 — 이 iPhone 수신 통화에 쓸 맞춤 벨 파일 이름. 조건이 하나라도 안 맞으면 null(= payload 지금 그대로).
 * 조건: 기준 빌드 non-null · VoIP `incoming_call` · 기기 빌드 ≥ 기준 · meta 이벤트가 call_incoming_* · 무음 아님 ·
 * 해석 음원이 dibay_custom · iPhone 재생 가능 형식 · meta `sound_asset_id` 가 있으면 같은 음원.
 */
export function resolveIosCustomCallRingFile(input: {
  out: NotificationSideEffectPayloadOut;
  callPushKind: string | null | undefined;
  appVersion: string | null | undefined;
  snapshot?: NotificationSoundSsotSnapshot;
  /** 시험용 — 미지정이면 IOS_CUSTOM_CALL_RING_MIN_BUILD. */
  minBuild?: number | null;
}): string | null {
  const minBuild = input.minBuild === undefined ? IOS_CUSTOM_CALL_RING_MIN_BUILD : input.minBuild;
  if (minBuild == null) return null;
  if (String(input.callPushKind ?? "").trim() !== "incoming_call") return null;
  const build = parseNotificationAppBuildNumber(input.appVersion);
  if (build == null || build < minBuild) return null;
  const meta = input.out.meta && typeof input.out.meta === "object" ? (input.out.meta as Record<string, unknown>) : null;
  const eventKey = typeof meta?.event_key === "string" ? meta.event_key.trim() : "";
  if (!isIosCallRingEventKey(eventKey)) return null;
  const policyRaw = meta?.ringtone_policy ?? meta?.ringtonePolicy;
  if (typeof policyRaw === "string" && policyRaw.trim() === "silent") return null;
  const ring = iosCallRingAssetForEvent(eventKey, input.snapshot ?? getNotificationSoundSsotSnapshot());
  if (!ring) return null;
  const metaAssetRaw = meta?.sound_asset_id ?? meta?.soundAssetId;
  const metaAsset = typeof metaAssetRaw === "string" ? metaAssetRaw.trim() : "";
  if (metaAsset && metaAsset !== ring.assetId) return null;
  return ring.fileName;
}

/**
 * VoIP data 에 맞춤 벨 이름을 넣은 사본 — 이름이 null 이면 **같은 객체**를 돌려준다(한 바이트도 안 바뀜).
 * iOS `VoIPPushRegistry` 는 `ios_sound_name` → `iosSoundName` → `sound` 순으로 읽는다.
 */
export function applyIosCustomCallRingToVoipData(
  data: Record<string, unknown>,
  ringFile: string | null
): Record<string, unknown> {
  if (!ringFile) return data;
  return { ...data, sound: ringFile, ios_sound_name: ringFile };
}
