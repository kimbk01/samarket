/**
 * 어드민 알림음 4단계 C — iPhone 맞춤 통화 벨 파일 동기화 (알림 동기화와 분리).
 *
 * - 알림 동기화(`native-notification-sound-channel-sync.ts`)는 call_* 를 빼는 Native Call HARD LOCK 그대로 둔다.
 *   통화 벨은 이 파일의 별도 함수 → 별도 네이티브 메서드 `NotificationSoundBridge.syncCallRingSounds` (iOS 새 빌드만).
 * - **꺼짐 동안(IOS_CUSTOM_CALL_RING_MIN_BUILD = null) 아무것도 하지 않는다** — 받지도 지우지도 않음.
 * - 대상은 call_incoming_* 의 맞춤 파일(dibay_custom·iPhone 재생 가능 형식·https)만. 네이티브는 `dibay_c_*` 만 정리.
 * - Android·웹은 동작 없음. 구 iOS 앱(메서드 없음) → UNIMPLEMENTED → 이 프로세스에서 다시 시도하지 않음.
 */
import {
  IOS_CALL_RING_EVENT_KEYS,
  iosCallRingAssetForEvent,
  isIosCustomCallRingEnabled,
} from "@/lib/notifications/ios-call-custom-ring";
import {
  NotificationSoundBridge,
  absoluteHttpsUrl,
  type NativeCallRingSoundEntry,
} from "@/lib/notifications/native-notification-sound-channel-sync";
import {
  getNotificationSoundSsotSnapshot,
  getNotificationSoundSsotSnapshotOrigin,
  type NotificationSoundSsotSnapshot,
} from "@/lib/notifications/notification-sound-resolver";
import { isCapacitorNativePlatform, resolveCapacitorShellPlatform } from "@/lib/platform/capacitor-native";

let lastSyncedSignature: string | null = null;
let inFlight = false;
let unsupported = false;

/** Pure — 받을 통화 벨 목록(빈 목록 = 네이티브가 `dibay_c_*` 를 모두 정리). */
export function buildNativeCallRingSoundEntries(
  snapshot: NotificationSoundSsotSnapshot = getNotificationSoundSsotSnapshot(),
  toAbsolute: (raw: string) => string = absoluteHttpsUrl
): NativeCallRingSoundEntry[] {
  const out: NativeCallRingSoundEntry[] = [];
  for (const eventKey of IOS_CALL_RING_EVENT_KEYS) {
    const ring = iosCallRingAssetForEvent(eventKey, snapshot);
    if (!ring) continue;
    const url = toAbsolute(ring.url);
    if (!url) continue;
    out.push({ eventKey, assetId: ring.assetId, url });
  }
  return out;
}

export function nativeCallRingSoundEntriesSignature(entries: NativeCallRingSoundEntry[]): string {
  return entries.map((e) => `${e.eventKey}|${e.assetId}|${e.url}`).join("\n");
}

/** hydrate 성공 직후 호출(fire-and-forget). 켜짐 + iOS 네이티브 + 어드민 데이터 적용 상태에서만. 실패는 조용히 무시. */
export async function syncNativeCallRingSoundsBestEffort(
  /** 시험용 — 미지정이면 IOS_CUSTOM_CALL_RING_MIN_BUILD. */
  minBuild?: number | null
): Promise<void> {
  if (!isIosCustomCallRingEnabled(minBuild)) return;
  if (typeof window === "undefined") return;
  if (!isCapacitorNativePlatform()) return;
  if (resolveCapacitorShellPlatform() !== "ios") return;
  if (getNotificationSoundSsotSnapshotOrigin() !== "hydrated") return;
  if (unsupported || inFlight) return;
  const entries = buildNativeCallRingSoundEntries(getNotificationSoundSsotSnapshot());
  const signature = nativeCallRingSoundEntriesSignature(entries);
  if (signature === lastSyncedSignature) return;
  inFlight = true;
  try {
    await NotificationSoundBridge.syncCallRingSounds({ entries });
    lastSyncedSignature = signature;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "UNIMPLEMENTED") unsupported = true;
  } finally {
    inFlight = false;
  }
}

export function resetNativeCallRingSoundSyncForTests(): void {
  lastSyncedSignature = null;
  inFlight = false;
  unsupported = false;
}
