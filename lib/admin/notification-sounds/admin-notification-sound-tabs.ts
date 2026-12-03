/**
 * 알림 1단계 — 알림음 화면의 탭(듣는 사람)·묶음·「적용」 칸 판정 (순수 함수, 표시 전용).
 * 근거: docs/audit/admin-notifications-audit-2026-12-02.md 페이지 2 「휴대폰 반영(코드 판정)」 표.
 * 재생·푸시 경로(`notification-sound-resolver`·`lib/push/**`·통화 코드)는 바꾸지 않는다 — 그 동작을 그대로 옮겨 적을 뿐이다.
 *
 * 코드 근거 (2026-12-02 재확인):
 * - 앱 안: `resolveNotificationSoundFromSnapshot` — mapping.enabled=false → silent, use_device_default → device_default 자산(재생 주소 없음 → 무음).
 * - Android 일반 알림: `buildNativeEventSoundEntries` — enabled 이고 dibay_custom/dibay_default 일 때만 음원 주소를 채널에 넣는다.
 *   기기 기본음 → 주소 없음 → 기본 채널(기본음).
 * - 3단계 3-1 (2026-12-03): 관리자 「소리 켜기」 끔 → 서버가 `soundMode=silent` 로 발송(`dispatch-push-for-user` ·
 *   `adminSilencedPushSoundMode`) → Android 무음 채널(`dibay_msg_silent_v1` = 소리·진동 없음) · iPhone `aps.sound` 생략.
 *   예외: critical 관리자 업무 푸시는 필수 알림음(D-Q7) → 관리자 탭은 「긴급 업무는 소리」.
 * - 3-2 (2026-12-03, 다음 출시 빌드): 끔 → 새 Android 앱은 「소리 없음·진동 있음」 채널(`soundModeV2=silent_vibrate` ·
 *   `dibay_msg_silent_vibrate_v1`), 구 앱은 위 무음 채널 그대로 → 「무음(최신 앱은 진동)」.
 * - iPhone 일반 알림(켜짐): 구 앱 `aps.sound = "default"` 기본음. 3-2 새 빌드(iOS 80 이상)는 맞춤 파일(dibay_custom)이면
 *   그 파일(`ios-notification-custom-sound.ts`) → 맞춤 파일 행은 「기본음(최신 앱은 맞춤 소리)」.
 * - 통화: 웹 `call-feedback-sound.ts` (silent/꺼짐 → 무음, custom → 파일, default → 합성 벨) ·
 *   Android `NativeMessengerCallSoundConfigFetcher` (꺼짐/silent → 무음, custom+주소 → 파일) · iPhone CallKit 시스템 벨.
 */
import type { NotificationSoundDomain } from "@/lib/notifications/notification-sound-types";
import {
  BENEFIT_NOTIFICATION_ITEM_KEYS,
  soundEventKeysOfItems,
} from "@/lib/notifications/notification-android-channel-v2";

export const ADMIN_SOUND_TABS = ["member", "owner", "admin", "call"] as const;
export type AdminSoundTab = (typeof ADMIN_SOUND_TABS)[number];

export type AdminSoundGroup =
  | "notice"
  | "benefit"
  | "support"
  | "chat"
  | "trade"
  | "order"
  | "community"
  | "system"
  | "owner_order"
  | "owner_settlement"
  | "admin_work"
  | "call_voice"
  | "call_video";

export type AdminSoundEventLike = { domain: NotificationSoundDomain | string; audience: string; event_key?: string | null };

/**
 * 회원 공지성 소리 3묶음 (알림 2단계 · 설계 「회원 공지성 소리는 3개로 나눕니다」).
 * 소리 키는 항목마다 1개 그대로(11-02 항목표 규칙 「항목마다 자기 소리 키, 공유 금지」) — 화면 묶음만 나눈다.
 * 묶음은 알림 항목표의 항목 키로 정하고, 소리 키는 그 항목의 soundEventKey 를 따른다(하드코딩한 소리 키 없음).
 */
const SUPPORT_ITEM_KEYS: ReadonlySet<string> = new Set([
  "support_reply",
  "support_case_status",
  "admin_note_reply",
  "admin_inbox_message",
  "chat_report_result",
  "chat_report_sanction",
]);
// 혜택 묶음 = Android 「혜택·이벤트」 채널(3-2)과 같은 상수 — 화면 묶음과 휴대폰 채널이 어긋나지 않게 한 곳에서 정한다.
const BENEFIT_SOUND_KEYS = soundEventKeysOfItems(BENEFIT_NOTIFICATION_ITEM_KEYS);
const SUPPORT_SOUND_KEYS = soundEventKeysOfItems(SUPPORT_ITEM_KEYS);

export function parseAdminSoundTab(raw: string | null | undefined): AdminSoundTab {
  const v = String(raw ?? "").trim().toLowerCase();
  return (ADMIN_SOUND_TABS as readonly string[]).includes(v) ? (v as AdminSoundTab) : "member";
}

/** domain call_voice/call_video → 통화, audience admin → 운영 관리자, audience owner → 매장 사장님, 나머지 → 회원 앱. */
export function adminSoundTabForEvent(ev: AdminSoundEventLike): AdminSoundTab {
  if (ev.domain === "call_voice" || ev.domain === "call_video") return "call";
  if (ev.audience === "admin") return "admin";
  if (ev.audience === "owner") return "owner";
  return "member";
}

export function adminSoundGroupForEvent(ev: AdminSoundEventLike): AdminSoundGroup {
  const tab = adminSoundTabForEvent(ev);
  if (tab === "call") return ev.domain === "call_video" ? "call_video" : "call_voice";
  if (tab === "admin") return "admin_work";
  if (tab === "owner") return ev.domain === "settlement" ? "owner_settlement" : "owner_order";
  switch (ev.domain) {
    case "admin": {
      const key = String(ev.event_key ?? "");
      if (BENEFIT_SOUND_KEYS.has(key)) return "benefit";
      if (SUPPORT_SOUND_KEYS.has(key)) return "support";
      return "notice";
    }
    case "messenger_direct":
    case "messenger_group":
      return "chat";
    case "trade":
      return "trade";
    case "delivery_user":
      return "order";
    case "community":
      return "community";
    default:
      return "system";
  }
}

/** 탭 안 묶음 순서 (회원 설정 화면 묶음 순서에 맞춤). */
export const ADMIN_SOUND_GROUP_ORDER: Readonly<Record<AdminSoundTab, readonly AdminSoundGroup[]>> = {
  member: ["notice", "benefit", "support", "chat", "trade", "order", "community", "system"],
  owner: ["owner_order", "owner_settlement"],
  admin: ["admin_work"],
  call: ["call_voice", "call_video"],
};

export type AdminSoundSource = "device" | "dibay" | "custom";

export type AdminSoundApplyValue =
  | "on"
  | "silent"
  | "silent_no_vibrate"
  | "silent_except_urgent"
  /** 3-2 — 구 앱 무음(진동 없음) · 최신 앱 소리 없음·진동 있음 */
  | "silent_vibrate_latest"
  /** 3-2 — 관리자 탭: 위와 같고 긴급 업무는 소리 */
  | "silent_vibrate_latest_except_urgent"
  | "default"
  /** 3-2 — iPhone: 구 앱 기본음 · 최신 앱 맞춤 소리 */
  | "default_custom_latest"
  | "device_default"
  | "app_ring"
  | "device_ring"
  | "system_ring";

export type AdminSoundApplyCell = {
  app: AdminSoundApplyValue;
  android: AdminSoundApplyValue;
  iphone: AdminSoundApplyValue;
};

/** 「적용」 칸 — 앱 안 · Android · iPhone 에서 실제로 나는 소리. */
export function adminSoundApplyCell(input: {
  tab: AdminSoundTab;
  enabled: boolean;
  source: AdminSoundSource;
  /** 음원의 iPhone 소리 이름(앱 안 번들 파일) — 통화 벨만 씀. 없으면 시스템 벨. */
  iosSoundName?: string | null;
}): AdminSoundApplyCell {
  if (input.tab === "call") {
    // 꺼짐 = 통화 벨 정책 silent → iPhone CallKit 무음 벨(CallKitSilentRingtone) (재감사: 「시스템 벨」로 잘못 표시)
    if (!input.enabled) return { app: "silent", android: "silent", iphone: "silent" };
    if (input.source === "device") return { app: "app_ring", android: "device_ring", iphone: "system_ring" };
    return { app: "on", android: "on", iphone: input.iosSoundName?.trim() ? "on" : "system_ring" };
  }
  if (!input.enabled) {
    if (input.tab === "admin") {
      return { app: "silent", android: "silent_vibrate_latest_except_urgent", iphone: "silent_except_urgent" };
    }
    return { app: "silent", android: "silent_vibrate_latest", iphone: "silent" };
  }
  if (input.source === "device") return { app: "silent", android: "device_default", iphone: "default" };
  return { app: "on", android: "on", iphone: input.source === "custom" ? "default_custom_latest" : "default" };
}

/** 반복 칸 — 지금 반복이 실제로 쓰이는 행만 (통화 벨은 반복 미적용 — 감사 4절 표 마지막 줄). */
export function adminSoundShowsRepeat(tab: AdminSoundTab, repeatAllowed: boolean): boolean {
  return repeatAllowed && tab !== "call";
}

/**
 * 화면에 보이는 소리 선택 — 「올린 파일」을 업로드 전에 눌러도 「DIBAY 기본음」으로 튀지 않게
 * 업로드를 기다리는 상태(`awaitingUpload`)를 따로 둔다. 저장은 파일이 있어야 켜진다.
 */
export function adminSoundSelection(actual: AdminSoundSource, pendingCustom: boolean): {
  shown: AdminSoundSource;
  awaitingUpload: boolean;
} {
  const awaitingUpload = pendingCustom && actual !== "custom";
  return { shown: awaitingUpload ? "custom" : actual, awaitingUpload };
}

/** 「현재 파일」 칸 — 기기 기본음을 고른 행은 이전 파일 이름이 아니라 「기기 기본음」, 미리듣기 없음. */
export function adminSoundCurrentFile(input: {
  actual: AdminSoundSource;
  awaitingUpload: boolean;
}): { kind: "device" | "awaiting" | "file"; canPreview: boolean } {
  if (input.awaitingUpload) return { kind: "awaiting", canPreview: false };
  if (input.actual === "device") return { kind: "device", canPreview: false };
  return { kind: "file", canPreview: true };
}
