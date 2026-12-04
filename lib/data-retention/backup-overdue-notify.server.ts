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
 * 재감사 v2 §2-4 — 「실제 백업 표 ↔ 등록부」 매일 대조: DB 함수 `admin_unregistered_backup_tables`(백업 이름 규칙
 * `archive.is_backup_object` 에 맞는데 등록부에 없는 표)를 읽어, 아직 알리지 않은 표가 있으면 최고관리자 알림 1건 + 표마다 감사 기록
 * `data_retention.backup_unregistered_notified` (target_id = `data_backup_unregistered:<schema>.<table>`).
 * 재감사 v2 §2-6 — 알림이 실제로 들어간 사람이 0명(`created < 1`)이면 실패로 센다 → 감사 기록을 남기지 않아 다음 날 다시 시도.
 * 실패가 하나라도 있으면 `error: "notify_failed"` (예약 작업이 500 으로 기록).
 *
 * 하루 호출: 목록 DB 함수 1 + 미등록 대조 DB 함수 1 + (기한 지남·미등록이 있으면) 감사 조회 1
 * + 새로 보낼 알림마다 (알림 + 감사 쓰기).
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
export const DATA_BACKUP_UNREGISTERED_KIND = "data_backup_unregistered";
export const DATA_BACKUP_ARCHIVE_LINK = "/admin/finance/archive";
export const DATA_BACKUP_OVERDUE_NOTIFIED_ACTION = "data_retention.backup_overdue_notified";
export const DATA_BACKUP_UNREGISTERED_NOTIFIED_ACTION = "data_retention.backup_unregistered_notified";
export const DATA_BACKUP_UNREGISTERED_RPC = "admin_unregistered_backup_tables";
const AUDIT_TARGET_TYPE = "data_backup";
/** 알림 본문에 적는 표 이름 최대 개수 */
const UNREGISTERED_BODY_MAX = 10;

type Notify = (sb: SupabaseClient, input: CreateAdminNotificationInput) => Promise<CreateAdminNotificationResult>;

export type BackupOverdueNotifyResult = {
  overdueGroups: number;
  alreadyNotified: number;
  notified: number;
  /** 알림 실패 + 받는 사람 0명 (다음 날 다시 시도) */
  failed: number;
  /** 등록부에 없는 실제 백업 표 수 (못 읽으면 null) */
  unregistered: number | null;
  /** 이번에 새로 알린 미등록 표 수 */
  unregisteredNotified: number;
  error: string | null;
};

type OverdueGroup = { key: string; schema: string; deadline: string; daysOver: number; tables: string[] };
type UnregisteredTable = { key: string; name: string };

export function backupOverdueKey(schema: string, deadline: string): string {
  return `${DATA_BACKUP_OVERDUE_KIND}:${schema}:${deadline}`;
}

export function backupUnregisteredKey(schema: string, table: string): string {
  return `${DATA_BACKUP_UNREGISTERED_KIND}:${schema}.${table}`;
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

function parseUnregistered(data: unknown): UnregisteredTable[] {
  const rows = Array.isArray(data) ? (data as { schema?: unknown; table?: unknown }[]) : [];
  const out: UnregisteredTable[] = [];
  for (const r of rows) {
    const schema = String(r?.schema ?? "").trim();
    const table = String(r?.table ?? "").trim();
    if (!schema || !table) continue;
    out.push({ key: backupUnregisteredKey(schema, table), name: `${schema}.${table}` });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** 알림이 실제로 1명 이상에게 들어갔나 (§2-6 — 받는 사람 0명은 실패) */
function delivered(r: CreateAdminNotificationResult): r is Extract<CreateAdminNotificationResult, { ok: true }> {
  return r.ok && r.created > 0;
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
  const nowMs = input.nowMs ?? Date.now();
  const empty: BackupOverdueNotifyResult = {
    overdueGroups: 0,
    alreadyNotified: 0,
    notified: 0,
    failed: 0,
    unregistered: null,
    unregisteredNotified: 0,
    error: null,
  };
  const [list, unreg] = await Promise.all([
    input.sb.rpc("admin_archive_backup_list"),
    input.sb.rpc(DATA_BACKUP_UNREGISTERED_RPC),
  ]);
  if (list.error) return { ...empty, error: "backup_list_failed" };
  const groups = overdueGroups((Array.isArray(list.data) ? list.data : []) as ArchiveBackupItem[], nowMs);
  const unregistered = unreg.error ? null : parseUnregistered(unreg.data);
  const base: BackupOverdueNotifyResult = {
    ...empty,
    overdueGroups: groups.length,
    unregistered: unregistered ? unregistered.length : null,
  };
  const unregError = unreg.error ? "unregistered_check_failed" : null;
  const keys = [...groups.map((g) => g.key), ...(unregistered ?? []).map((u) => u.key)];
  if (keys.length === 0) return { ...base, error: unregError };

  const sent = await input.sb
    .from("audit_logs")
    .select("target_id")
    .eq("target_type", AUDIT_TARGET_TYPE)
    .in("action", [DATA_BACKUP_OVERDUE_NOTIFIED_ACTION, DATA_BACKUP_UNREGISTERED_NOTIFIED_ACTION])
    .in("target_id", keys);
  if (sent.error) return { ...base, error: "notified_lookup_failed" };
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
    if (!delivered(r)) {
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

  let unregisteredNotified = 0;
  const newUnregistered = (unregistered ?? []).filter((u) => !done.has(u.key));
  if (newUnregistered.length > 0) {
    const names = newUnregistered.slice(0, UNREGISTERED_BODY_MAX).map((u) => u.name);
    const more = newUnregistered.length - names.length;
    const r = await notify(input.sb, {
      superAdminOnly: true,
      broadcastPermission: null,
      requiredPermission: null,
      kind: DATA_BACKUP_UNREGISTERED_KIND,
      severity: "warning",
      title: translateBy("ko", "admin_data_backup_unregistered_title"),
      body: translateBy("ko", "admin_data_backup_unregistered_body", {
        count: newUnregistered.length,
        tables: more > 0 ? `${names.join(", ")} +${more}` : names.join(", "),
      }),
      linkUrl: DATA_BACKUP_ARCHIVE_LINK,
      // 표 묶음이 바뀌면 새 알림 (같은 묶음은 감사 기록으로 다시 보내지 않음)
      dedupeKey: `${DATA_BACKUP_UNREGISTERED_KIND}:${newUnregistered.map((u) => u.name).join("|").slice(0, 200)}`,
      push: true,
    });
    if (!delivered(r)) {
      failed += 1;
    } else {
      unregisteredNotified = newUnregistered.length;
      for (const u of newUnregistered) {
        await appendAuditLog(input.sb, {
          actor_type: "system",
          target_type: AUDIT_TARGET_TYPE,
          target_id: u.key,
          action: DATA_BACKUP_UNREGISTERED_NOTIFIED_ACTION,
          after_json: { table: u.name, recipients: r.created },
        });
      }
    }
  }

  return {
    ...base,
    alreadyNotified: groups.length - todo.length,
    notified,
    failed,
    unregisteredNotified,
    error: failed > 0 ? "notify_failed" : unregError,
  };
}
