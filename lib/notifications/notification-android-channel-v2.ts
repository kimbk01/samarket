/**
 * 알림 3단계 3-2 (2026-12-03) — Android 「혜택·이벤트」 전용 채널 (설계 docs/audit/admin-notifications-stage3-design-2026-12-03.md B).
 *
 * 구 앱 호환: 구 앱은 모르는 채널 id 를 받으면 채팅 채널(`dibay_chat_messages_v1`)로 띄운다
 * (`DibayNotificationChannelRegistry.resolveBaseMessageChannelIdFromFcmData`). 그래서 서버는 기존 `androidChannelId`
 * (= DB 값, 지금 `dibay_admin_notice_v1`)를 그대로 보내고, 새 FCM data 필드 `androidChannelIdV2` 를 더 싣는다.
 * 새 앱은 V2 가 등록된 채널이면 그것을 기본 채널로 쓰고, 구 앱은 V2 를 몰라 지금 그대로다.
 *
 * 매핑은 운영 DB 가 아니라 이 코드 상수 하나 — 혜택 묶음 항목(알림 항목표 키)의 소리 키 → V2 채널.
 * 같은 묶음을 어드민 알림음 화면(`admin-notification-sound-tabs.ts` benefit)도 이 상수로 정한다.
 */
import { NOTIFICATION_ITEMS } from "@/lib/notifications/notification-item-registry";

/** 새 앱(3-2 빌드)에만 등록된 Android 채널. Android `DibayNotificationChannelRegistry.BENEFIT_MESSAGE_CHANNEL_ID` 와 같은 값. */
export const ANDROID_BENEFIT_CHANNEL_ID = "dibay_benefit_v1";

/** 회원 「혜택·이벤트」 묶음 — 알림 항목표 항목 키. */
export const BENEFIT_NOTIFICATION_ITEM_KEYS: ReadonlySet<string> = new Set(["campaign_marketing"]);

/** 항목 키 묶음 → 그 항목들의 소리 키(이벤트 키). 소리 키를 하드코딩하지 않는다. */
export function soundEventKeysOfItems(itemKeys: ReadonlySet<string>): ReadonlySet<string> {
  return new Set(
    NOTIFICATION_ITEMS.filter((i) => itemKeys.has(i.key) && i.soundEventKey).map((i) => String(i.soundEventKey))
  );
}

const BENEFIT_SOUND_EVENT_KEYS = soundEventKeysOfItems(BENEFIT_NOTIFICATION_ITEM_KEYS);

/** 이벤트 키 → 새 앱용 Android 기본 채널(V2). 해당 없으면 null. 통화 이벤트(call_*)는 항상 null. */
export function androidChannelIdV2ForEventKey(eventKey: string | null | undefined): string | null {
  const key = typeof eventKey === "string" ? eventKey.trim() : "";
  if (!key || key.startsWith("call_")) return null;
  return BENEFIT_SOUND_EVENT_KEYS.has(key) ? ANDROID_BENEFIT_CHANNEL_ID : null;
}
