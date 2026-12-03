/**
 * W4 — 관리자 SSOT 스냅샷 → Android 이벤트별 음원 채널 동기화 (메시지·일반 알림 전용).
 * 3단계 3-2 (2026-12-03) — iPhone 도 같은 메서드(`NotificationSoundBridge.syncEventSounds`)로 맞춤 음원을 받아 둔다
 *   (`Library/Sounds/dibay_n_<assetId>.caf`, 서버가 새 빌드에만 `aps.sound` 로 지정 — `ios-notification-custom-sound.ts`).
 *
 * - hydrate 성공 직후 호출(fire-and-forget). 소리 재생 hot path 와 무관하며 JS 에서 HTTP 를 만들지 않는다
 *   (음원 다운로드는 네이티브 백그라운드 스레드).
 * - call_* 이벤트는 보내지 않는다 (Native Call HARD LOCK 영역 분리).
 * - 구버전 앱(syncEventSounds 미구현 — 구 APK·플러그인 없는 구 iOS)은 UNIMPLEMENTED → 조용히 끝, 기존 기본음 그대로. 웹은 아무것도 안 함.
 * - 같은 내용이면 다시 보내지 않는다(프로세스 내 signature dedupe). 네이티브도 assetId/url 로 dedupe.
 */
import { isIosPlayableSoundUrl } from "@/lib/notifications/ios-playable-sound-url";
import { registerPlugin } from "@capacitor/core";
import {
  isCapacitorNativePlatform,
  resolveCapacitorShellPlatform,
} from "@/lib/platform/capacitor-native";
import {
  getNotificationSoundSsotSnapshot,
  getNotificationSoundSsotSnapshotOrigin,
  resolveNotificationSoundForEvent,
} from "@/lib/notifications/notification-sound-resolver";
import type { NotificationSoundSsotSnapshot } from "@/lib/notifications/notification-sound-resolver";
import { androidChannelIdV2ForEventKey } from "@/lib/notifications/notification-android-channel-v2";

export type NativeEventSoundEntry = {
  eventKey: string;
  assetId: string;
  /** 빈 문자열 = 사용자 지정 음원 없음(기본 채널·기본음). */
  url: string;
  baseChannelId: string;
  /**
   * 3-2 — 새 Android 앱용 기본 채널(혜택·이벤트 `dibay_benefit_v1`). 새 앱은 이 값이 등록된 채널이면 이벤트 음원 채널의
   * 기준으로 쓰고(FCM `androidChannelIdV2` 와 같은 기준), 구 앱은 모르는 필드라 무시한다(baseChannelId 그대로).
   */
  baseChannelIdV2?: string;
  label: string;
  /** 언어 SSOT S8-4a — 영어 이름. 네이티브가 앱 언어로 채널 이름을 고른다(구 앱은 무시). */
  labelEn: string;
};

/** 4단계 C — 통화 벨 전용 항목(iOS `syncCallRingSounds`). 알림 `syncEventSounds` 와 따로 보낸다. */
export type NativeCallRingSoundEntry = {
  eventKey: string;
  assetId: string;
  url: string;
};

type NotificationSoundBridgeSyncPlugin = {
  syncEventSounds(options: { entries: NativeEventSoundEntry[] }): Promise<Record<string, unknown>>;
  /** 4단계 C(iOS 새 빌드만) — 통화 벨 `dibay_c_*`. 사용처: `native-call-ring-sound-sync.ts`. */
  syncCallRingSounds(options: { entries: NativeCallRingSoundEntry[] }): Promise<Record<string, unknown>>;
};

/** 같은 플러그인 프록시를 통화 벨 동기화(`native-call-ring-sound-sync.ts`)도 쓴다 — registerPlugin 중복 등록 방지. */
export const NotificationSoundBridge = registerPlugin<NotificationSoundBridgeSyncPlugin>("NotificationSoundBridge");
const Bridge = NotificationSoundBridge;

let lastSyncedSignature: string | null = null;
let inFlight = false;
/** 구버전 APK — 네이티브 메서드 없음. 이 프로세스에서는 더 시도하지 않는다. */
let unsupported = false;

export function absoluteHttpsUrl(raw: string | null | undefined): string {
  const t = typeof raw === "string" ? raw.trim() : "";
  if (!t) return "";
  if (t.startsWith("https://")) return t;
  if (t.startsWith("/") && typeof window !== "undefined") {
    const origin = window.location?.origin ?? "";
    if (origin.startsWith("https://")) return `${origin}${t}`;
  }
  return "";
}

export type NativeEventSoundPlatform = "android" | "ios";

/**
 * Pure — 테스트 가능. 스냅샷의 모든 비통화 이벤트에 대해 전체 상태를 만든다.
 * iOS 는 서버가 맞춤 파일(`dibay_custom`)일 때만 소리 이름을 지정하므로 그 음원만 받는다(쓰지 않을 파일을 받지 않음).
 */
export function buildNativeEventSoundEntries(
  snapshot: NotificationSoundSsotSnapshot = getNotificationSoundSsotSnapshot(),
  platform: NativeEventSoundPlatform = "android"
): NativeEventSoundEntry[] {
  const out: NativeEventSoundEntry[] = [];
  const keys = [...snapshot.events.keys()].sort();
  for (const eventKey of keys) {
    if (eventKey.startsWith("call_")) continue;
    const ev = snapshot.events.get(eventKey);
    let url = "";
    let assetId = "";
    let baseChannelId = "";
    try {
      const r = resolveNotificationSoundForEvent(eventKey, { platform: "android" });
      baseChannelId = r.androidChannelId;
      assetId = r.assetId;
      const custom =
        r.enabled && (r.kind === "dibay_custom" || (platform === "android" && r.kind === "dibay_default"));
      url = custom ? absoluteHttpsUrl(r.webUrl) : "";
      // 3-2 재감사: iPhone 은 변환 가능한 형식(mp3·wav·m4a 등)만 받는다 — ogg·webm 은 받지 않고 기본음 그대로.
      if (platform === "ios" && url && !isIosPlayableSoundUrl(url)) url = "";
    } catch {
      continue;
    }
    if (!baseChannelId) continue;
    const baseChannelIdV2 = platform === "android" ? androidChannelIdV2ForEventKey(eventKey) : null;
    out.push({
      eventKey,
      assetId: url ? assetId : "",
      url,
      baseChannelId,
      ...(baseChannelIdV2 ? { baseChannelIdV2 } : {}),
      label: ev?.label_ko?.trim() || eventKey,
      labelEn: ev?.label_en?.trim() || "",
    });
  }
  return out;
}

export function nativeEventSoundEntriesSignature(entries: NativeEventSoundEntry[]): string {
  return entries
    .map((e) => `${e.eventKey}|${e.assetId}|${e.url}|${e.baseChannelId}|${e.baseChannelIdV2 ?? ""}`)
    .join("\n");
}

/** hydrate 성공 직후 호출. Android·iOS 네이티브 + 관리자 데이터 적용 상태에서만 동작. 실패는 조용히 무시. */
export async function syncNativeNotificationSoundChannelsBestEffort(): Promise<void> {
  if (typeof window === "undefined") return;
  if (!isCapacitorNativePlatform()) return;
  if (getNotificationSoundSsotSnapshotOrigin() !== "hydrated") return;
  const shell = resolveCapacitorShellPlatform();
  if (shell !== "android" && shell !== "ios") return;
  if (unsupported || inFlight) return;
  const entries = buildNativeEventSoundEntries(getNotificationSoundSsotSnapshot(), shell);
  const signature = nativeEventSoundEntriesSignature(entries);
  if (signature === lastSyncedSignature) return;
  inFlight = true;
  try {
    await Bridge.syncEventSounds({ entries });
    lastSyncedSignature = signature;
  } catch (error) {
    // 구버전 앱(UNIMPLEMENTED — 구 APK·플러그인 없는 구 iOS) → 기본음 유지, 재시도 안 함. 일시 실패 → 다음 hydrate 에서 재시도.
    const code = (error as { code?: unknown } | null)?.code;
    if (code === "UNIMPLEMENTED") unsupported = true;
  } finally {
    inFlight = false;
  }
}

export function resetNativeNotificationSoundChannelSyncForTests(): void {
  lastSyncedSignature = null;
  inFlight = false;
  unsupported = false;
}
