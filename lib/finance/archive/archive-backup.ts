/**
 * 보관 기록(압축본) 읽기 — `archive.data_backups` 를 읽기 전용 DB 함수로만 본다.
 * 단일 정의: docs/data-backup-retention-ssot.md · DB: supabase/migrations/20271202130000_archive_backup_viewer_rpcs.sql
 */

export type ArchiveBackupItem = {
  id: string;
  label: string;
  source_schema: string;
  source_table: string;
  row_count: number;
  reason: string;
  created_at: string;
  original_created_on: string;
  keep_original_until: string;
  keep_archive_until: string;
  original_dropped_at: string | null;
  stored_bytes: number;
  raw_bytes: number;
};

export type ArchiveBackupRowsPage = {
  ok: true;
  id: string;
  label: string;
  source_schema: string;
  source_table: string;
  row_count: number;
  keep_original_until: string;
  keep_archive_until: string;
  original_dropped_at: string | null;
  offset: number;
  limit: number;
  columns: string[];
  rows: Record<string, unknown>[];
};

export const ARCHIVE_ROWS_PAGE_DEFAULT = 50;
export const ARCHIVE_ROWS_PAGE_MAX = 500;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isArchiveBackupId(id: string): boolean {
  return UUID_RE.test(id.trim());
}

/** 쿼리 값 → 쪽 범위 (DB 함수도 같은 범위로 자른다) */
export function parseArchivePage(offsetRaw: string | null, limitRaw: string | null): { offset: number; limit: number } {
  const o = Number(offsetRaw ?? 0);
  const l = Number(limitRaw ?? ARCHIVE_ROWS_PAGE_DEFAULT);
  const offset = Number.isFinite(o) ? Math.max(0, Math.trunc(o)) : 0;
  const limit = Number.isFinite(l) ? Math.min(ARCHIVE_ROWS_PAGE_MAX, Math.max(1, Math.trunc(l))) : ARCHIVE_ROWS_PAGE_DEFAULT;
  return { offset, limit };
}

/** 셀 값 → 화면·CSV 문자열 (객체·배열은 JSON 그대로) */
export function archiveCellText(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function csvEscape(s: string): string {
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 압축본 전체 → CSV (엑셀 한글 깨짐 방지 BOM 은 응답에서 붙인다) */
export function archiveRowsToCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const head = columns.map(csvEscape).join(",");
  const body = rows.map((r) => columns.map((c) => csvEscape(archiveCellText(r[c]))).join(","));
  return [head, ...body].join("\n");
}
