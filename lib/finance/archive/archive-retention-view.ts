/**
 * 어드민 감사 5단계 SY6 (2026-12-03) — 자료 보관 화면의 기한 계산 (순수 함수 · 화면 전용).
 *
 * - 항목의 「다음 기한」 = 원본이 아직 있으면 원본 보관 기한(`keep_original_until`), 원본을 이미 지웠으면 압축본 보관 기한.
 * - 묶음 기한 = 항목 중 가장 이른 값 (예전: 첫 항목 값을 그대로 보여 다른 표의 더 이른 기한이 가려졌다).
 * - 남은 날 = 필리핀 날짜(PHT) 기준 오늘부터 기한 날짜까지. 0 = 오늘 기한, 음수 = 기한 지남.
 * - 정렬 = 다음 기한이 이른 묶음부터.
 */
import type { ArchiveBackupItem } from "@/lib/finance/archive/archive-backup";

const DAY_MS = 86_400_000;
const PHT_OFFSET_MS = 8 * 3_600_000;

function dateOnly(v: string | null | undefined): string | null {
  const s = String(v ?? "").trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function earliest(values: readonly (string | null)[]): string | null {
  const list = values.filter((v): v is string => Boolean(v)).sort();
  return list[0] ?? null;
}

/** 오늘(PHT)부터 기한 날짜까지 남은 날 — 날짜가 아니면 null */
export function archiveDaysLeft(until: string | null | undefined, nowMs: number = Date.now()): number | null {
  const d = dateOnly(until);
  if (!d) return null;
  const todayPht = new Date(nowMs + PHT_OFFSET_MS).toISOString().slice(0, 10);
  return Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${todayPht}T00:00:00Z`)) / DAY_MS);
}

/** 항목의 다음 기한 */
export function archiveItemDeadline(item: Pick<ArchiveBackupItem, "keep_original_until" | "keep_archive_until" | "original_dropped_at">): string | null {
  return item.original_dropped_at ? dateOnly(item.keep_archive_until) : dateOnly(item.keep_original_until);
}

export type ArchiveGroupView = {
  label: string;
  items: ArchiveBackupItem[];
  rows: number;
  stored: number;
  raw: number;
  /** 항목 중 가장 이른 원본 보관 기한 */
  keepOriginalUntil: string | null;
  /** 항목 중 가장 이른 압축본 보관 기한 */
  keepArchiveUntil: string | null;
  /** 항목 다음 기한 중 가장 이른 값 */
  deadline: string | null;
  daysLeft: number | null;
  expired: boolean;
};

export function buildArchiveGroups(items: readonly ArchiveBackupItem[], nowMs: number = Date.now()): ArchiveGroupView[] {
  const map = new Map<string, ArchiveBackupItem[]>();
  for (const it of items) {
    const list = map.get(it.label) ?? [];
    list.push(it);
    map.set(it.label, list);
  }
  const groups: ArchiveGroupView[] = [];
  for (const [label, list] of map) {
    const sortedItems = [...list].sort((a, b) =>
      String(archiveItemDeadline(a) ?? "9999").localeCompare(String(archiveItemDeadline(b) ?? "9999"))
    );
    const deadline = earliest(sortedItems.map(archiveItemDeadline));
    const daysLeft = archiveDaysLeft(deadline, nowMs);
    groups.push({
      label,
      items: sortedItems,
      rows: list.reduce((a, it) => a + it.row_count, 0),
      stored: list.reduce((a, it) => a + it.stored_bytes, 0),
      raw: list.reduce((a, it) => a + it.raw_bytes, 0),
      keepOriginalUntil: earliest(list.map((it) => dateOnly(it.keep_original_until))),
      keepArchiveUntil: earliest(list.map((it) => dateOnly(it.keep_archive_until))),
      deadline,
      daysLeft,
      expired: daysLeft != null && daysLeft < 0,
    });
  }
  return groups.sort(
    (a, b) => String(a.deadline ?? "9999").localeCompare(String(b.deadline ?? "9999")) || a.label.localeCompare(b.label)
  );
}
