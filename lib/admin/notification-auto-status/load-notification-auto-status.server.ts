import "server-only";

/**
 * 자동 알림 현황 읽기 (읽기 전용 · service role).
 *
 * 호출(요청 1회): DB 함수 `admin_notification_auto_status_groups(p_since)` 1번 — 기간 안 알림을
 * 회원(관리자) 1명 × 알림 종류(type + 항목 판정에 쓰는 display_payload 7칸)로 DB 에서 묶어 받는다
 * (마이그레이션 20271202260000 · 알림 1단계 재감사 2026-12-02 · Owner 「DB 적용 진행」).
 * 예전: 네 표를 1,000행씩 전부 읽어 JS 에서 셈 — 알림이 늘면 호출 수·전송량이 함께 늘었다.
 * 항목 판정은 TS(`aggregateNotificationAutoStatusGroups` → `resolveNotificationItem`) 그대로.
 * 상한: 묶음 MAX_GROUP_ROWS 행(운영 30일 237행). 닿으면 `truncated: true`.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  aggregateNotificationAutoStatusGroups,
  type AutoStatusGroupRow,
} from "@/lib/admin/notification-auto-status/aggregate-notification-auto-status";
import type {
  NotificationAutoStatusDays,
  NotificationAutoStatusPayload,
} from "@/lib/admin/notification-auto-status/notification-auto-status-types";

/** 묶음 행 상한 — 회원 수 × 알림 종류. 운영 30일 237행 · 90일도 수백 행. */
export const NOTIFICATION_AUTO_STATUS_MAX_GROUP_ROWS = 20_000;

type GroupRpcRow = {
  source: string;
  recipient_id: string;
  type: string;
  p_kind: string | null;
  p_role: string | null;
  p_campaign: string | null;
  p_preview: string | null;
  p_legacy: string | null;
  m_kind: string | null;
  m_role: string | null;
  total: number | string;
  read_count: number | string;
  push_sent: number | string;
  push_failed: number | string;
  last_at: string | null;
};

function n(v: number | string | null | undefined): number {
  const x = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
}

export function toAutoStatusGroupRow(r: GroupRpcRow): AutoStatusGroupRow {
  const admin = r.source === "admin";
  return {
    source: admin ? "admin" : "member",
    recipient_id: r.recipient_id,
    type: r.type,
    display_payload: admin
      ? null
      : {
          kind: r.p_kind,
          receiverRole: r.p_role,
          campaignType: r.p_campaign,
          previewKind: r.p_preview,
          legacyNotificationType: r.p_legacy,
          legacyMeta: { kind: r.m_kind, receiverRole: r.m_role },
        },
    total: n(r.total),
    read: n(r.read_count),
    push_sent: n(r.push_sent),
    push_failed: n(r.push_failed),
    last_at: r.last_at,
  };
}

export async function loadNotificationAutoStatus(
  svc: SupabaseClient,
  opts: { days: NotificationAutoStatusDays; now?: number }
): Promise<NotificationAutoStatusPayload> {
  const since = new Date((opts.now ?? Date.now()) - opts.days * 86_400_000).toISOString();
  const { data, error } = await svc
    .rpc("admin_notification_auto_status_groups", { p_since: since })
    .range(0, NOTIFICATION_AUTO_STATUS_MAX_GROUP_ROWS - 1);
  if (error) throw new Error(`auto_status_groups_read_failed: ${error.message}`);
  const rows = (Array.isArray(data) ? data : []) as GroupRpcRow[];
  const { tabs, unmatched } = aggregateNotificationAutoStatusGroups({ groups: rows.map(toAutoStatusGroupRow) });
  return {
    days: opts.days,
    since,
    truncated: rows.length >= NOTIFICATION_AUTO_STATUS_MAX_GROUP_ROWS,
    tabs,
    unmatched,
  };
}
