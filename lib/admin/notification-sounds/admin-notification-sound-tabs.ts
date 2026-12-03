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
 * - iPhone 일반 알림(켜짐): `apns-sender-impl.ts` `aps.sound = "default"` — 설치된 앱(iOS 79 이하)은 항상 기본음.
 * - 3-2 (다음 출시 빌드 — Android 진동 남는 무음·iPhone 맞춤 소리)는 아직 설치된 앱이 없어 이 칸에 넣지 않는다.
 *   출시 뒤 실제 설치 버전에 맞춰 문구를 바꾼다(재감사 2026-12-03: 「최신 앱」 표시가 출시 전엔 사실이 아님).
 * - 통화: 웹 `call-feedback-sound.ts` (silent/꺼짐 → 무음, custom → 파일, default → 합성 벨) ·
 *   Android `NativeMessengerCallSoundConfigFetcher` (꺼짐/silent → 무음, custom+주소 → 파일) · iPhone CallKit 시스템 벨.
 * - 4단계 (2026-12-03, docs/audit/admin-notifications-stage4-call-ring-design-2026-12-03.md):
 *   통화 수신 벨 볼륨 = 앱 안(웹 `call-feedback-sound.ts`)만 SSOT volume 적용(하한 20%). 설치된 Android 앱(101 이하)·iPhone 은
 *   휴대폰 벨 음량 그대로 — Android 새 필드 `ringtone_volume` 은 다음 출시 빌드(102)부터 읽으므로 화면에 넣지 않는다
 *   (3-2 재감사 규칙: 출시 전 기능을 화면에서 단정하지 않음). iPhone 맞춤 벨(`dibay_c_*`)은 서버 기준 빌드가 null(꺼짐)이라
 *   iPhone 칸은 지금 그대로. 출시·켜짐 뒤 실제 설치 버전에 맞춰 문구를 바꾼다.
 *   벨 시간 30초 고정(읽기 전용) · 반복 칸 없음(통화 행 반복 저장도 닫음 — `notification-sound-ssot-repeat-policy.ts`).
 */
import type { NotificationSoundDomain } from "@/lib/notifications/notification-sound-types";
import { CALL_RING_VOLUME_MIN } from "@/lib/notifications/call-sound-policy";
import { DEFAULT_INCOMING_RING_TIMEOUT_SECONDS } from "@/lib/community-messenger/messenger-call-ring-timeout";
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
  | "default"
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
      return { app: "silent", android: "silent_except_urgent", iphone: "silent_except_urgent" };
    }
    return { app: "silent", android: "silent_no_vibrate", iphone: "silent" };
  }
  if (input.source === "device") return { app: "silent", android: "device_default", iphone: "default" };
  return { app: "on", android: "on", iphone: "default" };
}

/** 반복 칸 — 지금 반복이 실제로 쓰이는 행만 (통화 벨은 반복 없음 — 4단계 결정표). */
export function adminSoundShowsRepeat(tab: AdminSoundTab, repeatAllowed: boolean): boolean {
  return repeatAllowed && tab !== "call";
}

/** 통화 벨 시간(초) — 고정, 화면은 읽기 전용(4단계). 서버 수신 푸시 `ring_timeout_seconds`·Android·iOS 30초 상수와 같은 값. */
export const ADMIN_CALL_RING_SECONDS = DEFAULT_INCOMING_RING_TIMEOUT_SECONDS;

export type AdminSoundVolumeControl =
  /** 슬라이더 — min(0~1)·안내 종류 */
  | { kind: "slider"; min: number; hint: "in_app" | "call_ring" }
  /** 슬라이더 없음 — 앱 안 연결음은 수신 벨 볼륨을 따른다(`call-feedback-sound.ts` vOut = vIn × 0.625). */
  | { kind: "follows_incoming" };

/**
 * 볼륨 칸 — 실제 동작 그대로.
 * - 통화 수신 벨: 앱 안 벨만 적용, 하한 20%(저장 검증·재생 모두 같은 하한).
 * - 통화 발신 연결음: 행 자체 볼륨은 쓰이지 않는다 → 슬라이더 없음.
 * - 그 밖(부재중·종료·거절 신호 포함): 앱 안 원샷 재생(`notification-sound-engine`)에만 적용.
 */
export function adminSoundVolumeControl(tab: AdminSoundTab, eventKey: string): AdminSoundVolumeControl {
  if (tab === "call") {
    if (eventKey === "call_incoming_voice" || eventKey === "call_incoming_video") {
      return { kind: "slider", min: CALL_RING_VOLUME_MIN, hint: "call_ring" };
    }
    if (eventKey === "call_outgoing_voice" || eventKey === "call_outgoing_video") {
      return { kind: "follows_incoming" };
    }
  }
  return { kind: "slider", min: 0, hint: "in_app" };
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
