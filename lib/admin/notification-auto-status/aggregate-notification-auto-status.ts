/**
 * 자동 알림 현황 — 읽은 행을 알림 항목별로 묶는다(순수 함수 · 서버 loader 와 시험이 같이 쓴다).
 *
 * - 항목 판정: 알림 항목 SSOT `notificationItemInputFromEvent` → `resolveNotificationItem` (새 매칭 규칙을 만들지 않는다).
 * - 같은 항목 = 한 줄(D-1). 그 항목의 kind 별 값은 `kinds` 에 둔다(줄을 눌러 펼침).
 * - 기간에 0건인 항목도 한 줄(D-3).
 * - 회원·사장님: notification_events(받은 사람 = user_id 중복 없이 · 읽음 = unread=false) + notification_deliveries(sent/failed).
 * - 관리자: admin_notifications(받은 사람 = recipient_admin_id · 읽음 = read_at 있음) + admin_notification_push_deliveries(sent/dead).
 *   관리자 업무 알림은 notification_events 에 쓰지 않는다(admin-notification-service 계약).
 */
import {
  notificationItemInputFromEvent,
  resolveNotificationItem,
  type NotificationItemDefinition,
} from "@/lib/notifications/notification-item-registry";
import {
  listAutoNotificationItems,
  NOTIFICATION_AUTO_EXCLUDED_ITEM_KEYS,
} from "@/lib/admin/notification-auto-status/notification-auto-status-item-list";
import {
  resolveAutoItemPreference,
  type AutoItemPreference,
} from "@/lib/admin/notification-auto-status/notification-auto-status-items";
import {
  NOTIFICATION_AUTO_MEMBER_GROUPS,
  type NotificationAutoItemRow,
  type NotificationAutoKindRow,
  type NotificationAutoStatusTab,
  type NotificationAutoUnmatched,
} from "@/lib/admin/notification-auto-status/notification-auto-status-types";

export type AutoStatusEventRow = {
  id: string;
  user_id: string;
  type: string;
  unread: boolean | null;
  created_at: string;
  display_payload: unknown;
};

export type AutoStatusDeliveryRow = { notification_event_id: string | null; status: string | null };

export type AutoStatusAdminRow = {
  id: string;
  recipient_admin_id: string;
  kind: string;
  read_at: string | null;
  created_at: string;
};

export type AutoStatusAdminPushRow = { notification_id: string; status: string | null };

/**
 * DB 묶음 한 줄 (`admin_notification_auto_status_groups`) — 회원(또는 관리자) 1명 × 알림 종류.
 * member: type + display_payload 판정 칸 · admin: kind(=type), 판정 칸 없음.
 */
export type AutoStatusGroupRow = {
  source: "member" | "admin";
  recipient_id: string;
  type: string;
  display_payload: unknown;
  total: number;
  read: number;
  push_sent: number;
  push_failed: number;
  last_at: string | null;
};

type Acc = {
  total: number;
  recipients: Set<string>;
  read: number;
  sent: number;
  failed: number;
  last: string | null;
};

function emptyAcc(): Acc {
  return { total: 0, recipients: new Set(), read: 0, sent: 0, failed: 0, last: null };
}

type ItemAcc = Acc & { kinds: Map<string, Acc> };

type Target = { item: ItemAcc; kind: Acc };

function addGroup(acc: Acc, g: AutoStatusGroupRow) {
  acc.total += g.total;
  if (g.recipient_id && g.total > 0) acc.recipients.add(g.recipient_id);
  acc.read += g.read;
  acc.sent += g.push_sent;
  acc.failed += g.push_failed;
  if (g.last_at && (!acc.last || g.last_at > acc.last)) acc.last = g.last_at;
}

/**
 * 행 단위 입력(옛 읽기 · 시험) → DB 묶음과 같은 모양. 묶음 판정·셈은 `aggregateNotificationAutoStatusGroups` 하나.
 */
export function groupAutoStatusRows(input: {
  events: readonly AutoStatusEventRow[];
  deliveries: readonly AutoStatusDeliveryRow[];
  adminRows: readonly AutoStatusAdminRow[];
  adminPush: readonly AutoStatusAdminPushRow[];
}): AutoStatusGroupRow[] {
  const sentByEvent = new Map<string, { s: number; f: number }>();
  for (const d of input.deliveries) {
    if (!d.notification_event_id) continue;
    const c = sentByEvent.get(d.notification_event_id) ?? { s: 0, f: 0 };
    if (d.status === "sent") c.s += 1;
    else if (d.status === "failed") c.f += 1;
    sentByEvent.set(d.notification_event_id, c);
  }
  const pushByAdmin = new Map<string, string | null>(input.adminPush.map((p) => [p.notification_id, p.status]));
  const out: AutoStatusGroupRow[] = [];
  for (const e of input.events) {
    const c = sentByEvent.get(e.id);
    out.push({
      source: "member",
      recipient_id: e.user_id,
      type: e.type,
      display_payload: e.display_payload,
      total: 1,
      read: e.unread === false ? 1 : 0,
      push_sent: c?.s ?? 0,
      push_failed: c?.f ?? 0,
      last_at: e.created_at,
    });
  }
  for (const a of input.adminRows) {
    const st = pushByAdmin.get(a.id);
    out.push({
      source: "admin",
      recipient_id: a.recipient_admin_id,
      type: a.kind,
      display_payload: null,
      total: 1,
      read: a.read_at ? 1 : 0,
      push_sent: st === "sent" ? 1 : 0,
      push_failed: st === "dead" ? 1 : 0,
      last_at: a.created_at,
    });
  }
  return out;
}

function kindRow(code: string, a: Acc): NotificationAutoKindRow {
  return {
    code,
    total: a.total,
    recipients: a.recipients.size,
    read: a.read,
    push_sent: a.sent,
    push_failed: a.failed,
    last_at: a.last,
  };
}

const GROUP_ORDER = new Map<string, number>(NOTIFICATION_AUTO_MEMBER_GROUPS.map((g, i) => [g, i]));

export function aggregateNotificationAutoStatus(input: {
  events: readonly AutoStatusEventRow[];
  deliveries: readonly AutoStatusDeliveryRow[];
  adminRows: readonly AutoStatusAdminRow[];
  adminPush: readonly AutoStatusAdminPushRow[];
  /** 시험에서 판정을 바꿔 끼울 때만 */
  preferenceOf?: (item: NotificationItemDefinition) => AutoItemPreference;
}): { tabs: Record<NotificationAutoStatusTab, NotificationAutoItemRow[]>; unmatched: NotificationAutoUnmatched[] } {
  return aggregateNotificationAutoStatusGroups({ groups: groupAutoStatusRows(input), preferenceOf: input.preferenceOf });
}

export function aggregateNotificationAutoStatusGroups(input: {
  groups: readonly AutoStatusGroupRow[];
  /** 시험에서 판정을 바꿔 끼울 때만 */
  preferenceOf?: (item: NotificationItemDefinition) => AutoItemPreference;
}): { tabs: Record<NotificationAutoStatusTab, NotificationAutoItemRow[]>; unmatched: NotificationAutoUnmatched[] } {
  const items = listAutoNotificationItems();
  const accs = new Map<string, ItemAcc>(items.map((i) => [i.key, { ...emptyAcc(), kinds: new Map() }]));
  const unmatched = new Map<string, NotificationAutoUnmatched>();
  const noteUnmatched = (source: NotificationAutoUnmatched["source"], type: string, kind: string | null, n: number) => {
    const k = `${source}|${type}|${kind ?? ""}`;
    const u = unmatched.get(k) ?? { source, type, kind, total: 0 };
    u.total += n;
    unmatched.set(k, u);
  };
  const target = (itemKey: string, code: string): Target | null => {
    const item = accs.get(itemKey);
    if (!item) return null;
    let kind = item.kinds.get(code);
    if (!kind) {
      kind = emptyAcc();
      item.kinds.set(code, kind);
    }
    return { item, kind };
  };

  for (const g of input.groups) {
    if (g.source === "member") {
      // 회원·사장님 — notification_events
      const itemInput = notificationItemInputFromEvent(g.type, g.display_payload);
      const item = resolveNotificationItem(itemInput);
      if (!item) {
        noteUnmatched("notification_events", g.type, itemInput.kind ?? null, g.total);
        continue;
      }
      if (NOTIFICATION_AUTO_EXCLUDED_ITEM_KEYS.has(item.key)) continue;
      const t = target(item.key, itemInput.kind || g.type);
      if (!t) continue;
      addGroup(t.item, g);
      addGroup(t.kind, g);
    } else {
      // 관리자 — admin_notifications (관리자 항목으로 판정될 때만; 회원 항목과 같은 type 이어도 섞지 않는다)
      const item = resolveNotificationItem({ eventType: g.type, receiverRole: "admin_ops" });
      if (!item || item.audience !== "admin") {
        noteUnmatched("admin_notifications", g.type, null, g.total);
        continue;
      }
      const t = target(item.key, g.type);
      if (!t) continue;
      addGroup(t.item, g);
      addGroup(t.kind, g);
    }
  }

  const prefOf = input.preferenceOf ?? resolveAutoItemPreference;
  const order = new Map(items.map((i, idx) => [i.key, idx]));
  const tabs: Record<NotificationAutoStatusTab, NotificationAutoItemRow[]> = { member: [], owner: [], admin: [] };
  for (const item of items) {
    const a = accs.get(item.key)!;
    const pref = prefOf(item);
    tabs[item.audience].push({
      key: item.key,
      label_ko: item.labelKo,
      label_en: item.labelEn,
      audience: item.audience,
      group: item.audience === "member" ? pref.group ?? "none" : null,
      pref: pref.parts,
      total: a.total,
      recipients: a.recipients.size,
      read: a.read,
      push_sent: a.sent,
      push_failed: a.failed,
      last_at: a.last,
      kinds: [...a.kinds]
        .map(([code, k]) => kindRow(code, k))
        .sort((x, y) => y.total - x.total || x.code.localeCompare(y.code)),
    });
  }
  const byCount = (x: NotificationAutoItemRow, y: NotificationAutoItemRow) =>
    y.total - x.total || (order.get(x.key) ?? 0) - (order.get(y.key) ?? 0);
  tabs.member.sort(
    (x, y) => (GROUP_ORDER.get(x.group ?? "none") ?? 99) - (GROUP_ORDER.get(y.group ?? "none") ?? 99) || byCount(x, y)
  );
  tabs.owner.sort(byCount);
  tabs.admin.sort(byCount);
  return {
    tabs,
    unmatched: [...unmatched.values()].sort((x, y) => y.total - x.total),
  };
}
