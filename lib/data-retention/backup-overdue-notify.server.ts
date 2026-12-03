import "server-only";
/**
 * R3·NS9 — 작업 백업 기한이 지나면 최고관리자에게 관리자 알림 1건. 실제 삭제는 하지 않는다
 * (docs/data-backup-retention-ssot.md: 기한이 된 항목은 Owner 승인 후 지운다).
 *
 * 알림 단위 = (백업 스키마 `source_schema`, 기한) — 그 기한이 지난 표들을 한 알림으로. 기한 계산은 자료 보관 화면(SY6)과 같은
 * `archiveItemDeadline`·`archiveDaysLeft`. label 은 쓰지 않는다(`public_backup_tables` 처럼 여러 표를 묶은 이름이 있음).
 *
 * 중복 방지(재감사 3) = **감사 기록**(2년 보관) `data_retention.backup_overdue_notified` (target_id = 알림 키).
 * 관리자 알림 행은 보관 표시 뒤 90일이면 지워지므로 그 행으로 거르면 다시 알림이 간다.
 * 받는 사람 확인 전에 이미 보낸 키를 한 번의 조회로 거른다.
 *
 * 하루 호출: 목록 DB 함수 1 + (기한 지난 것이 있으면) 감사 조회 1 + 새로 보낼 알림마다 (알림 + 감사 쓰기 1).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ArchiveBackupItem } from "@/lib/finance/archive/archive-backup";
import { archiveDaysLeft, archiveItemDeadline } from "@/lib/finance/archive/archive-retention-view";
import type {
  CreateAdminNotificationInput,
  CreateAdminNotificationResult,
} from "@/lib/admin/notifications/admin-notification-service";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { translateBy } from "@/lib/i18n/translate-by";

export const DATA_BACKUP_OVERDUE_KIND = "data_backup_overdue";
export const DATA_BACKUP_ARCHIVE_LINK = "/admin/finance/archive";
export const DATA_BACKUP_OVERDUE_NOTIFIED_ACTION = "data_retention.backup_overdue_notified";
const AUDIT_TARGET_TYPE = "data_backup";

type Notify = (sb: SupabaseClient, input: CreateAdminNotificationInput) => Promise<CreateAdminNotificationResult>;

export type BackupOverdueNotifyResult = {
  overdueGroups: number;
  alreadyNotified: number;
  notified: number;
  failed: number;
  error: string | null;
};

type OverdueGroup = { key: string; schema: string; deadline: string; daysOver: number; tables: string[] };

export function backupOverdueKey(schema: string, deadline: string): string {
  return `${DATA_BACKUP_OVERDUE_KIND}:${schema}:${deadline}`;
}

function overdueGroups(items: readonly ArchiveBackupItem[], nowMs: number): OverdueGroup[] {
  const map = new Map<string, OverdueGroup>();
  for (const it of items) {
    const deadline = archiveItemDeadline(it);
    const days = archiveDaysLeft(deadline, nowMs);
    if (!deadline || days == null || days >= 0) continue;
    const key = backupOverdueKey(it.source_schema, deadline);
    const g = map.get(key) ?? { key, schema: it.source_schema, deadline, daysOver: -days, tables: [] };
    g.tables.push(it.source_table);
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => a.deadline.localeCompare(b.deadline) || a.schema.localeCompare(b.schema));
}

export async function notifyOverdueBackups(input: {
  sb: SupabaseClient;
  nowMs?: number;
  notify?: Notify;
}): Promise<BackupOverdueNotifyResult> {
  const notify: Notify =
    input.notify ??
    (async (sb, n) => {
      const { createAdminNotification } = await import("@/lib/admin/notifications/admin-notification-service");
      return createAdminNotification(sb, n);
    });
  const empty = { overdueGroups: 0, alreadyNotified: 0, notified: 0, failed: 0 };
  const { data, error } = await input.sb.rpc("admin_archive_backup_list");
  if (error) return { ...empty, error: "backup_list_failed" };
  const groups = overdueGroups((Array.isArray(data) ? data : []) as ArchiveBackupItem[], input.nowMs ?? Date.now());
  if (groups.length === 0) return { ...empty, error: null };

  const sent = await input.sb
    .from("audit_logs")
    .select("target_id")
    .eq("target_type", AUDIT_TARGET_TYPE)
    .eq("action", DATA_BACKUP_OVERDUE_NOTIFIED_ACTION)
    .in(
      "target_id",
      groups.map((g) => g.key)
    );
  if (sent.error) return { ...empty, overdueGroups: groups.length, error: "notified_lookup_failed" };
  const done = new Set(((sent.data ?? []) as { target_id?: unknown }[]).map((r) => String(r.target_id ?? "")));
  const todo = groups.filter((g) => !done.has(g.key));

  let notified = 0;
  let failed = 0;
  for (const g of todo) {
    const r = await notify(input.sb, {
      superAdminOnly: true,
      broadcastPermission: null,
      requiredPermission: null,
      kind: DATA_BACKUP_OVERDUE_KIND,
      severity: "warning",
      title: translateBy("ko", "admin_data_backup_overdue_title"),
      body: translateBy("ko", "admin_data_backup_overdue_body", {
        label: `${g.schema} (${g.tables.length})`,
        deadline: g.deadline,
        days: g.daysOver,
      }),
      linkUrl: DATA_BACKUP_ARCHIVE_LINK,
      dedupeKey: g.key,
      push: true,
    });
    if (!r.ok) {
      failed += 1;
      continue;
    }
    notified += 1;
    await appendAuditLog(input.sb, {
      actor_type: "system",
      target_type: AUDIT_TARGET_TYPE,
      target_id: g.key,
      action: DATA_BACKUP_OVERDUE_NOTIFIED_ACTION,
      after_json: { schema: g.schema, deadline: g.deadline, tables: g.tables.slice(0, 50), recipients: r.created },
    });
  }
  return { overdueGroups: groups.length, alreadyNotified: groups.length - todo.length, notified, failed, error: null };
}
