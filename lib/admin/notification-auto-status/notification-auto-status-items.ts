/**
 * 자동 알림 현황 — 「회원 설정」·「사장님 설정」 칸 판정 (서버에서 실행).
 *
 * - 항목 목록은 `notification-auto-status-item-list.ts`(화면도 쓰는 순수 모듈). 이 모듈은 푸시 판정 코드(서버)를 import 한다.
 * - 설정 칸은 추측하지 않는다: 항목의 첫 견본(samples[0])으로 실제 푸시 판정 코드를 실행한다 —
 *   받는 역할 `resolveWebPushPreferenceRecipientRole` → 정책 `getNotificationPreferencePolicy` →
 *   `resolveEffectiveNotificationPreference` 가 보는 설정 칸(`memberDomainPushEnabled`·사장님 선택 알림·D-Q3 「매장·상점 알림」).
 * - 관리자 업무 알림(admin_notifications)은 회원 설정을 건너뛰고(`skip_settings_gate`) 소리만 관리자 「운영 알림음」을 따른다
 *   (admin-notification-service `adminWorkPushSoundMode`).
 */
import type { NotificationItemDefinition } from "@/lib/notifications/notification-item-registry";
import {
  getNotificationPreferencePolicy,
  STORE_SETTING_GOVERNED_META_KINDS,
} from "@/lib/notifications/policy/notification-preference-policy-registry";
import type { NotificationPreferenceDomain } from "@/lib/notifications/policy/notification-preference-policy-types";
import { resolveWebPushPreferenceRecipientRole } from "@/lib/notifications/web-push-user-settings-gate";
import type { MessageKey } from "@/lib/i18n/messages";
import type {
  NotificationAutoMemberGroup,
  NotificationAutoPrefPart,
} from "@/lib/admin/notification-auto-status/notification-auto-status-types";

export type AutoItemPreference = Readonly<{
  group: NotificationAutoMemberGroup | null;
  parts: NotificationAutoPrefPart[];
}>;

function keyPart(key: MessageKey): NotificationAutoPrefPart {
  return { k: "key", key };
}

/** 회원 설정 화면 묶음 (NotificationsSettingsContent `domainRows` · 혜택·이벤트 묶음). */
function memberGroupOfDomain(domain: NotificationPreferenceDomain): NotificationAutoMemberGroup {
  switch (domain) {
    case "marketing":
      return "marketing";
    case "trade_chat":
    case "trade_events":
      return "trade";
    case "order":
    case "order_chat":
      return "order";
    case "community_chat":
      // 회원 설정에서 「채팅 알림」 바로 아래(맨 위 묶음)로 옮겨진 칸 — 같은 묶음에 둔다.
      return "chat";
    case "community_social":
    case "notice":
    case "system_test":
      return "community";
    default:
      return "none";
  }
}

/** `memberDomainPushEnabled` 가 보는 회원 설정 칸 — 그 화면 키 그대로. */
function memberDomainParts(domain: NotificationPreferenceDomain): NotificationAutoPrefPart[] {
  switch (domain) {
    case "trade_chat":
      return [keyPart("notifications_chat"), keyPart("settings_notif_trade_chat")];
    case "community_chat":
      return [keyPart("notifications_chat"), keyPart("settings_notif_community_chat")];
    case "order":
    case "order_chat":
      return [keyPart("settings_notif_order")];
    case "trade_events":
      return [keyPart("settings_notif_trade_events")];
    case "community_social":
      return [keyPart("settings_notif_community_social")];
    case "notice":
    case "system_test":
      return [keyPart("settings_notif_notice")];
    case "marketing":
      return [{ k: "marketing" }];
    default:
      return [keyPart("admin_notif_auto_pref_none")];
  }
}

export function resolveAutoItemPreference(item: NotificationItemDefinition): AutoItemPreference {
  const memberTab = item.audience === "member";
  if (item.audience === "admin") return { group: null, parts: [{ k: "admin_sound" }] };

  const s = item.samples[0];
  const kind = s?.kind?.trim() || null;
  const recipientRole = resolveWebPushPreferenceRecipientRole({
    user_id: "",
    notification_type: "",
    title: "",
    link_url_absolute: null,
    occurred_at: "",
    meta: {
      ...(s?.eventType ? { event_type: s.eventType } : {}),
      ...(kind ? { kind } : {}),
      ...(s?.receiverRole ? { receiverRole: s.receiverRole } : {}),
    },
  });
  const policy = getNotificationPreferencePolicy({ eventType: s?.eventType, metaKind: kind, recipientRole });
  const domain = policy.preferenceDomain;
  const group = memberTab ? memberGroupOfDomain(domain) : null;

  if (policy.policyClass === "n_a" || domain === "call") {
    return { group: memberTab ? "none" : null, parts: [keyPart("admin_notif_auto_pref_call")] };
  }
  // effective-notification-preference: mandatory 또는 금융 영역 = 설정과 관계없이 보냄
  if (policy.policyClass === "mandatory" || domain === "member_financial" || domain === "owner_financial") {
    return { group, parts: [keyPart("admin_notif_auto_pref_mandatory")] };
  }
  // D-Q3: 「매장·상점 알림」 끔 → 이 종류 푸시 차단(필수 제외)
  const store: NotificationAutoPrefPart[] =
    kind && STORE_SETTING_GOVERNED_META_KINDS.has(kind) ? [keyPart("settings_notif_store")] : [];
  if (policy.recipientRole === "owner" || domain === "owner_order_ops") {
    return { group, parts: [keyPart("store_owner_notif_push_label"), ...store] };
  }
  return { group, parts: [...memberDomainParts(domain), ...store] };
}
