import "server-only";
/**
 * 운영 기록 표 자동 정리 실행 (R1·R2) — 표 목록·기간은 `retention-policy.ts` 하나만 본다.
 *
 * 표 하나당 Supabase 호출:
 * - 시험 실행: 대상 수 1 (count head)
 * - 실제 실행: 대상 수 1 + (대상 > 상한이면 5,000번째 행 시각·id 1) + DELETE 1. 대상 0 이면 DELETE 없음.
 * - 감사 기록: DB 함수 `data_retention_archive_audit_logs` 1 (archive 로 옮긴 뒤 삭제 · 상한 5천 · service_role 전용).
 *
 * 5천 행 상한: 대상이 상한보다 많으면 (시각, id) 오름차순 5,000번째 행까지 지운다 → 정확히 5천 행
 * (같은 시각 행이 많아도 id 로 끊어 멈추지 않는다 · 재감사 5).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DATA_RETENTION_BATCH_LIMIT,
  DATA_RETENTION_TARGETS,
  dataRetentionCutoffIso,
  type DataRetentionRunResult,
  type DataRetentionTableResult,
  type DataRetentionTarget,
} from "@/lib/data-retention/retention-policy";

export const DATA_RETENTION_AUDIT_ARCHIVE_RPC = "data_retention_archive_audit_logs";

function errText(e: unknown): string {
  if (e && typeof e === "object" && "message" in e) return String((e as { message?: unknown }).message ?? "error").slice(0, 300);
  return String(e ?? "error").slice(0, 300);
}

async function runTarget(
  sb: SupabaseClient,
  target: DataRetentionTarget,
  deleteEnabled: boolean,
  nowMs: number
): Promise<DataRetentionTableResult> {
  const cutoff = dataRetentionCutoffIso(target, nowMs);
  const base: DataRetentionTableResult = {
    key: target.key,
    table: target.table,
    time_column: target.timeColumn,
    days: target.days,
    cutoff,
    eligible: null,
    deleted: 0,
    capped: false,
    error: null,
  };
  try {
    const counted = await sb.from(target.table).select("*", { count: "exact", head: true }).lt(target.timeColumn, cutoff);
    if (counted.error) return { ...base, error: errText(counted.error) };
    const eligible = typeof counted.count === "number" ? counted.count : 0;
    const capped = eligible > DATA_RETENTION_BATCH_LIMIT;
    if (!deleteEnabled || eligible === 0) return { ...base, eligible, capped: deleteEnabled ? false : capped };

    if (target.mode === "archive_then_delete") {
      const { data, error } = await sb.rpc(DATA_RETENTION_AUDIT_ARCHIVE_RPC, {
        p_older_than: cutoff,
        p_limit: DATA_RETENTION_BATCH_LIMIT,
      });
      if (error) return { ...base, eligible, error: errText(error) };
      return { ...base, eligible, capped, deleted: Math.max(0, Math.trunc(Number(data) || 0)) };
    }

    let query = sb.from(target.table).delete({ count: "exact" }).lt(target.timeColumn, cutoff);
    if (capped) {
      // 시각·id 순 5,000번째 행 = 경계. 경계보다 이른 행 + 같은 시각이면 id 가 경계 이하인 행 → 정확히 5천 행
      // (같은 시각 행이 많아도 멈추지 않음). id 목록을 URL 로 보내지 않아 요청 1번으로 지운다.
      const b = await sb
        .from(target.table)
        .select(`${target.timeColumn}, id`)
        .lt(target.timeColumn, cutoff)
        .order(target.timeColumn, { ascending: true })
        .order("id", { ascending: true })
        .range(DATA_RETENTION_BATCH_LIMIT - 1, DATA_RETENTION_BATCH_LIMIT - 1);
      if (b.error) return { ...base, eligible, error: errText(b.error) };
      const row = ((b.data ?? []) as unknown as Record<string, unknown>[])[0];
      const ts = row ? String(row[target.timeColumn] ?? "") : "";
      const id = row ? String(row.id ?? "") : "";
      if (!ts || !id) return { ...base, eligible, error: "boundary_not_found" };
      const col = target.timeColumn;
      query = query.or(`${col}.lt."${ts}",and(${col}.eq."${ts}",id.lte.${id})`);
    }
    const del = await query;
    if (del.error) return { ...base, eligible, capped, error: errText(del.error) };
    return { ...base, eligible, capped, deleted: typeof del.count === "number" ? del.count : 0 };
  } catch (e) {
    return { ...base, error: errText(e) };
  }
}

export async function runDataRetention(input: {
  sb: SupabaseClient;
  deleteEnabled: boolean;
  nowMs?: number;
}): Promise<DataRetentionRunResult> {
  const nowMs = input.nowMs ?? Date.now();
  const tables: DataRetentionTableResult[] = [];
  // 차례로 — 한 번에 몰아 부르지 않는다(운영 DB 부하 · 표마다 결과 기록)
  for (const target of DATA_RETENTION_TARGETS) {
    tables.push(await runTarget(input.sb, target, input.deleteEnabled, nowMs));
  }
  return {
    dry_run: !input.deleteEnabled,
    delete_enabled: input.deleteEnabled,
    ran_at: new Date(nowMs).toISOString(),
    batch_limit: DATA_RETENTION_BATCH_LIMIT,
    tables,
  };
}
