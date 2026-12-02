import "server-only";

/**
 * 자동 알림 현황 읽기 (읽기 전용 · service role).
 *
 * 호출(요청 1회): 기간 안 notification_events 쪽 수 + notification_deliveries 쪽 수 + admin_notifications 쪽 수 +
 * admin_notification_push_deliveries 쪽 수. 쪽 = 1,000행. 회원 쪽과 관리자 쪽은 동시에 읽는다.
 * - 푸시 기록은 알림이 만들어진 뒤에 생기므로(created_at ≥ 알림 created_at ≥ 기간 시작) 같은 기간으로 읽으면 빠짐이 없다 —
 *   알림 id 를 200개씩 `in` 으로 나눠 묻는 것보다 호출이 적다(운영 90일: 알림 3,023 · 알림 연결 푸시 2,055행).
 * - 상한: 표마다 최대 MAX_PAGES 쪽. 닿으면 `truncated: true`.
 * - display_payload 는 항목 판정에 쓰는 6칸만 JSON 경로로 읽는다(`notificationItemInputFromEvent` 가 보는 칸).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  aggregateNotificationAutoStatus,
  type AutoStatusAdminPushRow,
  type AutoStatusAdminRow,
  type AutoStatusDeliveryRow,
  type AutoStatusEventRow,
} from "@/lib/admin/notification-auto-status/aggregate-notification-auto-status";
import type {
  NotificationAutoStatusDays,
  NotificationAutoStatusPayload,
} from "@/lib/admin/notification-auto-status/notification-auto-status-types";

const PAGE = 1000;
/** 표마다 최대 쪽 수(30,000행) — 운영 90일 최대 표가 11,756행(푸시 기록 전체)이라 여유 있음. */
export const NOTIFICATION_AUTO_STATUS_MAX_PAGES = 30;

type PageResult<T> = { rows: T[]; truncated: boolean };

async function readPages<T>(
  label: string,
  fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<PageResult<T>> {
  const rows: T[] = [];
  for (let page = 0; page < NOTIFICATION_AUTO_STATUS_MAX_PAGES; page += 1) {
    const from = page * PAGE;
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error) throw new Error(`${label}_read_failed: ${error.message}`);
    const chunk = (Array.isArray(data) ? data : []) as T[];
    rows.push(...chunk);
    if (chunk.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

type EventSelectRow = {
  id: string;
  user_id: string;
  type: string;
  unread: boolean | null;
  created_at: string;
  p_kind: string | null;
  p_role: string | null;
  p_campaign: string | null;
  p_preview: string | null;
  p_legacy: string | null;
  m_kind: string | null;
  m_role: string | null;
};

const EVENT_SELECT =
  "id, user_id, type, unread, created_at, " +
  "p_kind:display_payload->>kind, p_role:display_payload->>receiverRole, p_campaign:display_payload->>campaignType, " +
  "p_preview:display_payload->>previewKind, p_legacy:display_payload->>legacyNotificationType, " +
  "m_kind:display_payload->legacyMeta->>kind, m_role:display_payload->legacyMeta->>receiverRole";

function toEventRow(r: EventSelectRow): AutoStatusEventRow {
  return {
    id: r.id,
    user_id: r.user_id,
    type: r.type,
    unread: r.unread,
    created_at: r.created_at,
    display_payload: {
      kind: r.p_kind,
      receiverRole: r.p_role,
      campaignType: r.p_campaign,
      previewKind: r.p_preview,
      legacyNotificationType: r.p_legacy,
      legacyMeta: { kind: r.m_kind, receiverRole: r.m_role },
    },
  };
}

export async function loadNotificationAutoStatus(
  svc: SupabaseClient,
  opts: { days: NotificationAutoStatusDays; now?: number }
): Promise<NotificationAutoStatusPayload> {
  const since = new Date((opts.now ?? Date.now()) - opts.days * 86_400_000).toISOString();

  const memberSide = (async () => {
    const events = await readPages<EventSelectRow>("auto_status_events", (from, to) =>
      svc
        .from("notification_events")
        .select(EVENT_SELECT)
        .gte("created_at", since)
        .order("id", { ascending: true })
        .range(from, to)
    );
    const deliveries = await readPages<AutoStatusDeliveryRow>("auto_status_deliveries", (from, to) =>
      svc
        .from("notification_deliveries")
        .select("notification_event_id, status")
        .gte("created_at", since)
        .not("notification_event_id", "is", null)
        .order("id", { ascending: true })
        .range(from, to)
    );
    return { events, deliveries };
  })();

  const adminSide = (async () => {
    const adminRows = await readPages<AutoStatusAdminRow>("auto_status_admin", (from, to) =>
      svc
        .from("admin_notifications")
        .select("id, recipient_admin_id, kind, read_at, created_at")
        .gte("created_at", since)
        .order("id", { ascending: true })
        .range(from, to)
    );
    const adminPush = await readPages<AutoStatusAdminPushRow>("auto_status_admin_push", (from, to) =>
      svc
        .from("admin_notification_push_deliveries")
        .select("notification_id, status")
        .gte("created_at", since)
        .order("notification_id", { ascending: true })
        .range(from, to)
    );
    return { adminRows, adminPush };
  })();

  const [m, a] = await Promise.all([memberSide, adminSide]);
  const { tabs, unmatched } = aggregateNotificationAutoStatus({
    events: m.events.rows.map(toEventRow),
    deliveries: m.deliveries.rows,
    adminRows: a.adminRows.rows,
    adminPush: a.adminPush.rows,
  });
  return {
    days: opts.days,
    since,
    truncated: m.events.truncated || m.deliveries.truncated || a.adminRows.truncated || a.adminPush.truncated,
    tabs,
    unmatched,
  };
}
