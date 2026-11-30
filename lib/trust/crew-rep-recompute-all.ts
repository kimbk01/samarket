/**
 * CREW REP 전체 재계산 — 매일 03:00 PHT 예약 작업과 정책 전환 스크립트가 같은 함수를 쓴다.
 * 대상 = 원장 사건이 있거나 스냅샷이 있는 회원(기록 없는 회원은 50 그대로라 계산할 것이 없다).
 * 기간 가중(180일 절반·365일 제외)·깨끗한 활동 월은 시간이 지나면 바뀌므로 매일 다시 계산해야 한다.
 *
 * 2026-12-01 묶음 재계산(`crew-rep-recompute-batch.ts`): 회원을 200명씩 묶어 읽고 쓴다(계산은 같은 계산기).
 * 대상 순서 = 계산한 지 오래된 순 — 시간 상한(`deadlineMs`)으로 남은 회원은 다음 실행이 먼저 계산한다.
 * 설계: docs/audit/supabase-request-surge-2026-11-18/crew-rep-daily-batch-design-2026-12-01.md
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { recomputeCrewRepBatch } from "@/lib/trust/crew-rep-recompute-batch";
import type { CrewRepRecomputeCause } from "@/lib/trust/trust-event-ledger";

type Sb = SupabaseClient<any>;

export type CrewRepRecomputeRow = {
  memberId: string;
  before: number | null;
  after: number;
  axis: { trade: number; manner: number; participation: number };
};

export type CrewRepRecomputeAllResult = {
  members: number;
  changed: number;
  failed: number;
  /** 시간 상한으로 이번에 계산하지 못한 회원 수(다음 실행이 먼저) */
  deferred: number;
  rows: CrewRepRecomputeRow[];
};

/**
 * 스냅샷 없는 사건 회원을 찾는 기간(매일 작업) — 사건 기록 즉시 재계산 실패·동기화 일괄 기록(즉시 재계산 없음)을
 * 매일 작업이 처음 계산한다. 매일 작업이 이 기간보다 오래 멈춘 경우만 빠질 수 있다(정책 전환 스크립트는 기간 없이 전체).
 */
export const CREW_REP_ORPHAN_LOOKBACK_DAYS = 30;
const PAGE = 1000;

/**
 * 대상 회원: ① 스냅샷 없는 사건 회원(먼저) ② 스냅샷 회원 — 계산한 지 오래된 순.
 * 예전: 원장·스냅샷 **전체 행**을 회원 id 로 훑음(원장 행 수만큼 커짐).
 * 스냅샷은 `member_id` 순으로 페이지를 읽고(읽는 동안 다른 쓰기로 순서가 밀리지 않게) 메모리에서 계산 시각 순으로 정렬.
 * `orphanLookbackDays: null` = 원장 전체를 훑어 예전과 같은 집합(정책 전환 스크립트).
 */
export async function listCrewRepTargetMemberIds(
  sb: Sb,
  asOf: Date,
  opts?: { orphanLookbackDays?: number | null }
): Promise<string[]> {
  const snaps: { member_id: string; calculated_at: string | null }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from("member_trust_snapshots")
      .select("member_id, calculated_at")
      .order("member_id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as { member_id: string; calculated_at: string | null }[];
    for (const r of rows) if (r.member_id) snaps.push(r);
    if (rows.length < PAGE) break;
  }
  snaps.sort((a, b) => {
    const at = a.calculated_at ?? "";
    const bt = b.calculated_at ?? "";
    if (at !== bt) return at < bt ? -1 : 1;
    return a.member_id < b.member_id ? -1 : a.member_id > b.member_id ? 1 : 0;
  });
  const known = new Set(snaps.map((r) => r.member_id));
  const orphans = new Set<string>();
  const lookback = opts?.orphanLookbackDays === undefined ? CREW_REP_ORPHAN_LOOKBACK_DAYS : opts.orphanLookbackDays;
  const since = lookback == null ? null : new Date(asOf.getTime() - lookback * 86_400_000).toISOString();
  for (let from = 0; ; from += PAGE) {
    let q = sb.from("trust_events").select("id, member_id");
    if (since) q = q.gte("created_at", since);
    const { data, error } = await q.order("id", { ascending: true }).range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as { member_id: string }[];
    for (const r of rows) if (r.member_id && !known.has(r.member_id)) orphans.add(r.member_id);
    if (rows.length < PAGE) break;
  }
  /** 페이지를 읽는 사이 새 스냅샷이 끼면 같은 회원이 두 번 올 수 있다 — 한 번만 */
  return [...new Set([...[...orphans].sort(), ...snaps.map((r) => r.member_id)])];
}

export async function recomputeAllCrewRep(
  sb: Sb,
  opts: {
    cause: CrewRepRecomputeCause;
    asOf?: Date;
    dryRun?: boolean;
    deadlineMs?: number;
    /** 기본 30일 · null = 원장 전체(정책 전환) */
    orphanLookbackDays?: number | null;
  }
): Promise<CrewRepRecomputeAllResult> {
  const asOf = opts.asOf ?? new Date();
  const ids = await listCrewRepTargetMemberIds(sb, asOf, { orphanLookbackDays: opts.orphanLookbackDays });
  const result = await recomputeCrewRepBatch(sb, ids, {
    asOf,
    cause: opts.cause,
    dryRun: opts.dryRun,
    deadlineMs: opts.deadlineMs,
  });
  const rows: CrewRepRecomputeRow[] = result.rows;
  return {
    members: ids.length,
    changed: rows.filter((r) => r.before == null || Math.abs(r.before - r.after) >= 0.01).length,
    failed: result.failed,
    deferred: result.deferred,
    rows,
  };
}
