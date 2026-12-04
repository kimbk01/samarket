/**
 * 시스템 › 자료 › 보관 기간 화면 — API 응답 모양 + 표시 줄 계산 (순수 · 화면 공용).
 * 표·기간은 `retention-policy.ts` 하나만 본다. 「기한 지난 행」 = 마지막 실행(시험 실행이면 대상 수만)의 결과.
 */
import {
  DATA_RETENTION_TARGETS,
  type DataRetentionTableResult,
  type DataRetentionTarget,
} from "@/lib/data-retention/retention-policy";

export type DataRetentionJobRun = { at: string; result: Record<string, unknown> };

export type DataRetentionScreenResponse = {
  ok: true;
  enabled: { cleanup: boolean; orphanGc: boolean; pointExpire: boolean };
  runs: { cleanup: DataRetentionJobRun | null; orphanGc: DataRetentionJobRun | null; pointExpire: DataRetentionJobRun | null };
};

export type DataRetentionRowView = {
  target: DataRetentionTarget;
  eligible: number | null;
  deleted: number | null;
  capped: boolean;
  error: string | null;
  /** 마지막 실행이 시험 실행(지우지 않음)이었나 */
  dryRun: boolean;
};

export type DataRetentionRowStatus =
  | { kind: "error"; error: string }
  | { kind: "dry"; eligible: number }
  | { kind: "capped" }
  | { kind: "ok" }
  | { kind: "unknown" };

/** 결과 칸 — 시험 실행이면 「상한 도달」 대신 「대상 n건 · 시험 실행」 (재감사 5) */
export function dataRetentionRowStatus(row: DataRetentionRowView): DataRetentionRowStatus {
  if (row.error) return { kind: "error", error: row.error };
  if (row.eligible == null) return { kind: "unknown" };
  if (row.dryRun) return row.eligible > 0 ? { kind: "dry", eligible: row.eligible } : { kind: "ok" };
  return row.capped ? { kind: "capped" } : { kind: "ok" };
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** SSOT 표 순서대로, 마지막 실행 결과를 표 이름으로 붙인다 (실행 기록에 없는 표는 빈 값) */
export function buildDataRetentionRows(lastRun: DataRetentionJobRun | null): DataRetentionRowView[] {
  const tables = Array.isArray(lastRun?.result?.tables) ? (lastRun!.result.tables as Partial<DataRetentionTableResult>[]) : [];
  const byTable = new Map(tables.map((t) => [String(t.table ?? ""), t]));
  const dryRun = lastRun?.result?.dry_run !== false;
  return DATA_RETENTION_TARGETS.map((target) => {
    const r = byTable.get(target.table);
    return {
      target,
      eligible: r ? num(r.eligible) : null,
      deleted: r ? num(r.deleted) : null,
      capped: Boolean(r?.capped),
      error: r && typeof r.error === "string" && r.error ? r.error : null,
      dryRun,
    };
  });
}

export function jobNumber(run: DataRetentionJobRun | null, key: string): number | null {
  return run ? num(run.result[key]) : null;
}
