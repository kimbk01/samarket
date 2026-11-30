/**
 * CREW REP 묶음 재계산 (2026-12-01 · Owner 「구현 승인」)
 * 설계: docs/audit/supabase-request-surge-2026-11-18/crew-rep-daily-batch-design-2026-12-01.md
 *
 * 계산은 1명 경로와 같은 순수 계산기(`calculateCrewRep`)·같은 평가자 계산(`buildCrewRepRaterContexts`)·
 * 같은 저장 행(`buildTrustSnapshotRow`·`buildTrustHistoryRow`)을 쓴다. 바뀌는 것은 읽기·쓰기를 회원 묶음 단위로 하는 것뿐.
 * 평가자 현재 점수는 그 묶음을 읽을 때의 값이다(1명씩 차례로 저장하며 읽던 순서 의존이 없어짐 — 설계 §3).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { calculateCrewRep, type CrewRepCalculation, type CrewRepLedgerEvent } from "@/lib/trust/crew-rep-calculator";
import {
  buildCrewRepRaterContexts,
  buildTrustHistoryRow,
  buildTrustSnapshotRow,
  crewRepRaterIds,
  isTrustScoreHistoryChange,
  recomputeMemberTrustSnapshot,
  type CrewRepRaterSourceRows,
  type CrewRepRecomputeCause,
} from "@/lib/trust/trust-event-ledger";

type Sb = SupabaseClient<any>;

/**
 * 매일 재계산이 전체 재계산을 멈추는 시각(요청 시작 뒤) — 5분 제한(maxDuration 300) 전에 저장을 끝내고
 * 남은 회원은 다음 실행이 먼저 계산한다(대상 순서 = 계산한 지 오래된 순 · 설계 B5).
 */
export const CREW_REP_DAILY_DEADLINE_MS = 240_000;

/** 한 번에 계산하는 회원 수 */
export const CREW_REP_BATCH_MEMBERS = 200;
/** `.in()` 한 번에 넣는 id 수 — 요청 주소 길이 상한 안(uuid 37자 × 100 ≈ 3.7KB) */
export const CREW_REP_IN_CHUNK = 100;
/** 한 요청이 돌려주는 행 상한(PostgREST 기본 1000) 안에서 페이지로 읽는다 */
const PAGE = 1000;

export type CrewRepBatchRow = {
  memberId: string;
  before: number | null;
  after: number;
  axis: { trade: number; manner: number; participation: number };
};

export type CrewRepBatchResult = {
  rows: CrewRepBatchRow[];
  failed: number;
  /** 시간 상한으로 이번 실행에서 계산하지 못한 회원 수(다음 실행이 먼저 계산 — 오래된 계산 순) */
  deferred: number;
};

function chunk<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * id 목록을 100개씩 나눠 `.in(col, ids)` 로 읽고, 각 조각은 1000행씩 페이지로 끝까지 읽는다.
 * 두 번째 목록(`in2`)이 있으면 그것도 100개씩 나눠 조각마다 곱으로 읽는다(요청 주소 길이 상한).
 * `order` 로 페이지 순서를 고정한다. 오류면 throw(묶음 전체를 1명 경로로 되돌림).
 */
async function selectAllIn<T>(
  sb: Sb,
  table: string,
  select: string,
  col: string,
  ids: readonly string[],
  opts: { order: string[]; extra?: (q: any) => any; in2?: { col: string; ids: readonly string[] } }
): Promise<T[]> {
  const out: T[] = [];
  const second = opts.in2 ? chunk([...new Set(opts.in2.ids)], CREW_REP_IN_CHUNK) : [null];
  if (opts.in2 && second.length === 0) return out;
  for (const part of chunk([...new Set(ids)], CREW_REP_IN_CHUNK)) {
    for (const part2 of second) {
      for (let from = 0; ; from += PAGE) {
        let q = sb.from(table).select(select).in(col, part);
        if (opts.in2 && part2) q = q.in(opts.in2.col, part2);
        if (opts.extra) q = opts.extra(q);
        for (const o of opts.order) q = q.order(o, { ascending: true });
        const { data, error } = await q.range(from, from + PAGE - 1);
        if (error) throw new Error(`${table}: ${error.message}`);
        const rows = (data ?? []) as T[];
        out.push(...rows);
        if (rows.length < PAGE) break;
      }
    }
  }
  return out;
}

type EventRow = CrewRepLedgerEvent & { member_id: string };

/** 묶음 회원의 원장 사건 — 회원별·발생 시각 순(1명 경로 `loadMemberEvents` 와 같은 열·같은 순서) */
async function loadEventsByMember(sb: Sb, memberIds: readonly string[]): Promise<Map<string, CrewRepLedgerEvent[]>> {
  const rows = await selectAllIn<EventRow>(
    sb,
    "trust_events",
    "member_id, id, event_type, status, occurred_at, counterparty_id, metadata",
    "member_id",
    memberIds,
    { order: ["occurred_at", "id"] }
  );
  const out = new Map<string, CrewRepLedgerEvent[]>();
  for (const id of memberIds) out.set(id, []);
  for (const { member_id, ...ev } of rows) out.get(member_id)?.push(ev as CrewRepLedgerEvent);
  return out;
}

/** 묶음 안 평가자 전체의 상태 재료를 테이블마다 한 번에 읽는다 */
async function loadRaterSources(
  sb: Sb,
  memberIds: readonly string[],
  raterIds: readonly string[]
): Promise<{
  profiles: CrewRepRaterSourceRows["profiles"];
  snaps: CrewRepRaterSourceRows["snaps"];
  devices: CrewRepRaterSourceRows["devices"];
  blocks: { user_id: string; blocked_user_id: string }[];
  sanctions: CrewRepRaterSourceRows["sanctions"];
  given: CrewRepRaterSourceRows["given"];
  reciprocal: { reviewer_id: string; reviewee_id: string }[];
}> {
  if (!raterIds.length) {
    return { profiles: [], snaps: [], devices: [], blocks: [], sanctions: [], given: [], reciprocal: [] };
  }
  const [profiles, snaps, devices, blocks, sanctions, given, reciprocal] = await Promise.all([
    selectAllIn<CrewRepRaterSourceRows["profiles"][number]>(sb, "profiles", "id, created_at, phone_verified", "id", raterIds, {
      order: ["id"],
    }),
    selectAllIn<CrewRepRaterSourceRows["snaps"][number]>(
      sb,
      "member_trust_snapshots",
      "member_id, manner_battery_percent",
      "member_id",
      raterIds,
      { order: ["member_id"] }
    ),
    selectAllIn<CrewRepRaterSourceRows["devices"][number]>(
      sb,
      "user_devices",
      "id, user_id, device_id",
      "user_id",
      [...memberIds, ...raterIds],
      { order: ["id"] }
    ),
    selectAllIn<{ user_id: string; blocked_user_id: string }>(
      sb,
      "user_blocks",
      "id, user_id, blocked_user_id",
      "user_id",
      raterIds,
      { order: ["id"], in2: { col: "blocked_user_id", ids: memberIds }, extra: (q) => q.is("released_at", null) }
    ),
    selectAllIn<CrewRepRaterSourceRows["sanctions"][number]>(
      sb,
      "sanctions",
      "id, user_id, sanction_type, start_at, end_at, revoked_at",
      "user_id",
      raterIds,
      { order: ["id"], extra: (q) => q.is("revoked_at", null) }
    ),
    selectAllIn<CrewRepRaterSourceRows["given"][number]>(
      sb,
      "transaction_reviews",
      "id, reviewer_id, public_review_type",
      "reviewer_id",
      raterIds,
      { order: ["id"] }
    ),
    selectAllIn<{ reviewer_id: string; reviewee_id: string }>(
      sb,
      "transaction_reviews",
      "id, reviewer_id, reviewee_id",
      "reviewer_id",
      memberIds,
      { order: ["id"], in2: { col: "reviewee_id", ids: raterIds }, extra: (q) => q.eq("public_review_type", "good") }
    ),
  ]);
  return { profiles, snaps, devices, blocks, sanctions, given, reciprocal };
}

/** 묶음 재료에서 한 회원 몫만 골라 1명 경로와 같은 모양으로 만든다 */
export function pickRaterSourceForMember(
  memberId: string,
  ids: readonly string[],
  all: Awaited<ReturnType<typeof loadRaterSources>>
): CrewRepRaterSourceRows {
  const idSet = new Set(ids);
  return {
    profiles: all.profiles.filter((r) => idSet.has(r.id)),
    snaps: all.snaps.filter((r) => idSet.has(r.member_id)),
    devices: all.devices.filter((r) => r.user_id === memberId || idSet.has(r.user_id)),
    blockerIds: all.blocks.filter((r) => r.blocked_user_id === memberId && idSet.has(r.user_id)).map((r) => r.user_id),
    sanctions: all.sanctions.filter((r) => idSet.has(r.user_id)),
    given: all.given.filter((r) => idSet.has(r.reviewer_id)),
    reciprocalRevieweeIds: all.reciprocal
      .filter((r) => r.reviewer_id === memberId && idSet.has(r.reviewee_id))
      .map((r) => r.reviewee_id),
  };
}

/**
 * 회원 목록을 묶음으로 다시 계산한다.
 * - `deadlineMs`(절대 시각)를 넘기면 남은 회원은 계산하지 않고 `deferred` 로 돌려준다.
 * - 묶음 저장이 실패하면 그 묶음만 1명 경로(`recomputeMemberTrustSnapshot`)로 다시 한다.
 */
export async function recomputeCrewRepBatch(
  sb: Sb,
  memberIds: readonly string[],
  opts: { asOf: Date; cause: CrewRepRecomputeCause; dryRun?: boolean; deadlineMs?: number; batchSize?: number }
): Promise<CrewRepBatchResult> {
  const size = Math.max(1, opts.batchSize ?? CREW_REP_BATCH_MEMBERS);
  /** 같은 회원이 두 번 오면 묶음 upsert 가 같은 행을 두 번 바꾸려다 실패한다 — 중복 제거 */
  const parts = chunk([...new Set(memberIds)], size);
  const rows: CrewRepBatchRow[] = [];
  let failed = 0;
  let deferred = 0;

  for (let p = 0; p < parts.length; p++) {
    const part = parts[p]!;
    if (opts.deadlineMs != null && Date.now() > opts.deadlineMs) {
      for (let q = p; q < parts.length; q++) deferred += parts[q]!.length;
      break;
    }
    try {
      const done = await recomputeOneBatch(sb, part, opts);
      rows.push(...done.rows);
      failed += done.failed;
    } catch (e) {
      console.error("[crew-rep batch] batch_failed_fallback", e instanceof Error ? e.message : e);
      if (opts.dryRun) {
        failed += part.length;
        continue;
      }
      for (let k = 0; k < part.length; k++) {
        const memberId = part[k]!;
        /** 되돌림(1명 경로)도 시간 상한을 지킨다 — 넘기면 남은 회원은 다음 실행으로(감사 재감사 중간 2) */
        if (opts.deadlineMs != null && Date.now() > opts.deadlineMs) {
          deferred += part.length - k;
          for (let q = p + 1; q < parts.length; q++) deferred += parts[q]!.length;
          return { rows, failed, deferred };
        }
        try {
          const { data: prev } = await sb
            .from("member_trust_snapshots")
            .select("manner_battery_percent")
            .eq("member_id", memberId)
            .maybeSingle();
          const before =
            (prev as { manner_battery_percent?: number | null } | null)?.manner_battery_percent != null
              ? Number((prev as { manner_battery_percent: number }).manner_battery_percent)
              : null;
          const calc = await recomputeMemberTrustSnapshot(sb, memberId, opts.asOf, { cause: opts.cause });
          rows.push({ memberId, before, after: calc.score, axis: calc.axis });
        } catch (err) {
          failed += 1;
          console.error("[crew-rep recompute]", memberId.slice(0, 8), err instanceof Error ? err.message : err);
        }
      }
    }
  }
  return { rows, failed, deferred };
}

async function recomputeOneBatch(
  sb: Sb,
  memberIds: readonly string[],
  opts: { asOf: Date; cause: CrewRepRecomputeCause; dryRun?: boolean }
): Promise<{ rows: CrewRepBatchRow[]; failed: number }> {
  const eventsByMember = await loadEventsByMember(sb, memberIds);
  const idsByMember = new Map<string, string[]>();
  const allRaters = new Set<string>();
  for (const id of memberIds) {
    const ids = crewRepRaterIds(eventsByMember.get(id) ?? []);
    idsByMember.set(id, ids);
    for (const r of ids) allRaters.add(r);
  }
  const [sources, prevRows, profileRows] = await Promise.all([
    loadRaterSources(sb, memberIds, [...allRaters]),
    selectAllIn<{ member_id: string; manner_battery_percent: number | null; policy_version: string | null }>(
      sb,
      "member_trust_snapshots",
      "member_id, manner_battery_percent, policy_version",
      "member_id",
      memberIds,
      { order: ["member_id"] }
    ),
    opts.dryRun
      ? Promise.resolve([] as { id: string; trust_score: number | null }[])
      : selectAllIn<{ id: string; trust_score: number | null }>(sb, "profiles", "id, trust_score", "id", memberIds, {
          order: ["id"],
        }),
  ]);
  const prevBy = new Map(prevRows.map((r) => [r.member_id, r] as const));
  const profileScoreBy = new Map(profileRows.map((r) => [r.id, r.trust_score] as const));

  const calcs: { memberId: string; calc: CrewRepCalculation; prevScore: number | null; prev: (typeof prevRows)[number] | null }[] = [];
  for (const memberId of memberIds) {
    const events = eventsByMember.get(memberId) ?? [];
    const ids = idsByMember.get(memberId) ?? [];
    const raters = ids.length
      ? buildCrewRepRaterContexts(memberId, ids, pickRaterSourceForMember(memberId, ids, sources), opts.asOf)
      : {};
    const calc = calculateCrewRep({ events, raters, asOf: opts.asOf });
    const prev = prevBy.get(memberId) ?? null;
    const prevScore = prev?.manner_battery_percent != null ? Number(prev.manner_battery_percent) : null;
    calcs.push({ memberId, calc, prevScore, prev });
  }

  const rows: CrewRepBatchRow[] = calcs.map((c) => ({
    memberId: c.memberId,
    before: c.prevScore,
    after: c.calc.score,
    axis: c.calc.axis,
  }));
  if (opts.dryRun) return { rows, failed: 0 };

  const nowIso = new Date().toISOString();
  const { error: upErr } = await sb
    .from("member_trust_snapshots")
    .upsert(calcs.map((c) => buildTrustSnapshotRow(c.memberId, c.calc, nowIso)) as never, { onConflict: "member_id" });
  if (upErr) throw new Error(`member_trust_snapshots: ${upErr.message}`);

  let failed = 0;
  let okRows = rows;
  const historyMembers = calcs.filter((c) => isTrustScoreHistoryChange(c.prev, c.calc));
  if (historyMembers.length) {
    const history = historyMembers.map((c) => buildTrustHistoryRow(c.memberId, c.prevScore, c.calc, opts.cause, null));
    const { error: hErr } = await sb.from("member_trust_score_history").insert(history as never);
    if (hErr) {
      /** 1명 경로와 같게 — 이력 저장 실패 회원은 실패로만 센다(결과 줄에서 뺌). 스냅샷은 이미 저장됨(두 경로 같음) */
      console.error("[crew-rep batch] history_insert_failed", hErr.message);
      failed += historyMembers.length;
      const lost = new Set(historyMembers.map((c) => c.memberId));
      okRows = rows.filter((r) => !lost.has(r.memberId));
    }
  }

  /** 읽기 호환 다리 — 프로필 값이 스냅샷 점수와 다를 때만 쓴다(같으면 쓸 것이 없음) */
  for (const c of calcs) {
    const current = profileScoreBy.get(c.memberId);
    if (current != null && Math.abs(Number(current) - c.calc.score) < 1e-9) continue;
    const { error } = await sb
      .from("profiles")
      .update({ trust_score: c.calc.score } as never)
      .eq("id", c.memberId);
    if (error) console.error("[crew-rep batch] profile_bridge_failed", c.memberId.slice(0, 8), error.message);
  }
  return { rows: okRows, failed };
}
