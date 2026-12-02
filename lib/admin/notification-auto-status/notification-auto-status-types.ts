/**
 * 어드민 「알림 › 자동 알림 현황」 응답 형태 (docs/audit/admin-notifications-audit-2026-12-02.md 페이지 1-D·설계 「자동 알림 현황」 ·
 * 시안 admin-notifications-mockup-2026-12-02.html ④). 서버·화면이 함께 쓰는 순수 타입 — 서버 모듈을 import 하지 않는다.
 */
import type { NotificationItemAudience } from "@/lib/notifications/notification-item-registry";

export const NOTIFICATION_AUTO_STATUS_DAYS = [7, 30, 90] as const;
export type NotificationAutoStatusDays = (typeof NOTIFICATION_AUTO_STATUS_DAYS)[number];

export function parseNotificationAutoStatusDays(raw: unknown): NotificationAutoStatusDays {
  const n = Number(raw);
  return (NOTIFICATION_AUTO_STATUS_DAYS as readonly number[]).includes(n) ? (n as NotificationAutoStatusDays) : 30;
}

export const NOTIFICATION_AUTO_STATUS_TABS = ["member", "owner", "admin"] as const satisfies readonly NotificationItemAudience[];
export type NotificationAutoStatusTab = (typeof NOTIFICATION_AUTO_STATUS_TABS)[number];

export function parseNotificationAutoStatusTab(raw: unknown): NotificationAutoStatusTab {
  return (NOTIFICATION_AUTO_STATUS_TABS as readonly string[]).includes(String(raw)) ? (raw as NotificationAutoStatusTab) : "member";
}

/** 회원 탭 묶음 = 회원 설정 화면의 묶음(NotificationsSettingsContent 순서) + 끄는 곳이 없는 항목. */
/** 회원 설정 화면 순서 — 맨 위 「알림」 묶음의 채팅 알림·telRING 채팅·친구(알림 1단계에서 옮김) → 혜택 → 거래 → 주문 → 커뮤니티. */
export const NOTIFICATION_AUTO_MEMBER_GROUPS = ["chat", "marketing", "trade", "order", "community", "none"] as const;
export type NotificationAutoMemberGroup = (typeof NOTIFICATION_AUTO_MEMBER_GROUPS)[number];

/**
 * 「회원 설정」·「사장님 설정」 칸 한 조각 — 화면이 키로 그린다.
 * - key: 카탈로그 키(회원·사장님 설정 화면이 쓰는 키 그대로, 또는 이 화면 키)
 * - marketing: 회원 설정 「혜택·이벤트 알림 받기」(이름 = 마케팅 동의 문서 제목)
 * - admin_sound: 관리자 업무 알림 — 끄는 곳 없음, 소리만 「운영 알림음 (내 계정)」
 */
export type NotificationAutoPrefPart =
  | { k: "key"; key: string }
  | { k: "marketing" }
  | { k: "admin_sound" };

export type NotificationAutoKindRow = {
  /** 저장된 kind(없으면 알림 종류 type) */
  code: string;
  total: number;
  recipients: number;
  read: number;
  push_sent: number;
  push_failed: number;
  last_at: string | null;
};

export type NotificationAutoItemRow = {
  key: string;
  label_ko: string;
  label_en: string;
  audience: NotificationItemAudience;
  /** 회원 탭만 — 다른 탭은 null */
  group: NotificationAutoMemberGroup | null;
  pref: NotificationAutoPrefPart[];
  total: number;
  recipients: number;
  read: number;
  push_sent: number;
  push_failed: number;
  last_at: string | null;
  /** 이 기간에 나온 kind 별 값(건수 많은 순). 2개 이상일 때 줄을 눌러 펼친다. */
  kinds: NotificationAutoKindRow[];
};

export type NotificationAutoUnmatched = {
  source: "notification_events" | "admin_notifications";
  type: string;
  kind: string | null;
  total: number;
};

export type NotificationAutoStatusPayload = {
  days: NotificationAutoStatusDays;
  since: string;
  /** 읽기 상한에 닿아 일부만 셌다 */
  truncated: boolean;
  tabs: Record<NotificationAutoStatusTab, NotificationAutoItemRow[]>;
  /** 알림 항목표에 없는 종류 — 화면에 그리지 않고 점검용으로만 돌려준다 */
  unmatched: NotificationAutoUnmatched[];
};
