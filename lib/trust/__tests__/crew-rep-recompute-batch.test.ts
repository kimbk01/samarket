/**
 * CREW REP 묶음 재계산 — 1명 경로와 같은 결과 · 묶음당 호출 수 · 시간 상한 · 실패 시 1명 경로
 * 설계: docs/audit/supabase-request-surge-2026-11-18/crew-rep-daily-batch-design-2026-12-01.md
 */
import { describe, expect, it, vi } from "vitest";
import { recomputeMemberTrustSnapshot } from "@/lib/trust/trust-event-ledger";
import { recomputeCrewRepBatch } from "@/lib/trust/crew-rep-recompute-batch";
import { recomputeAllCrewRep } from "@/lib/trust/crew-rep-recompute-all";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** 표 이름 → 행 배열을 가진 작은 가짜 Supabase(이 기능이 쓰는 필터만) */
function fakeDb(seed: Tables, opts?: { failUpsert?: string; failUpsertOnce?: string }) {
  const tables: Tables = JSON.parse(JSON.stringify(seed));
  const calls: string[] = [];
  const meta = { maxIn: 0, upsertFailedOnce: false };
  const keyOf: Record<string, string> = { member_trust_snapshots: "member_id", profiles: "id" };

  function query(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    const orders: { col: string; asc: boolean; nullsFirst?: boolean }[] = [];
    let range: [number, number] | null = null;
    let mode: "select" | "update" = "select";
    let patch: Row = {};
    const q: Record<string, unknown> = {};
    const self = () => q;
    q.select = () => self();
    q.eq = (c: string, v: unknown) => (filters.push((r) => r[c] === v), self());
    q.in = (c: string, vs: unknown[]) => (
      (meta.maxIn = Math.max(meta.maxIn, vs.length)),
      filters.push((r) => vs.includes(r[c])),
      self()
    );
    q.is = (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), self());
    q.gte = (c: string, v: string) => (filters.push((r) => String(r[c] ?? "") >= v), self());
    q.order = (col: string, o?: { ascending?: boolean; nullsFirst?: boolean }) => (
      orders.push({ col, asc: o?.ascending !== false, nullsFirst: o?.nullsFirst }),
      self()
    );
    q.range = (a: number, b: number) => ((range = [a, b]), self());
    q.update = (p: Row) => ((mode = "update"), (patch = p), self());
    const run = () => {
      let rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      if (mode === "update") {
        calls.push(`update:${table}`);
        for (const r of rows) Object.assign(r, patch);
        return { data: null, error: null };
      }
      calls.push(`select:${table}`);
      rows = [...rows].sort((a, b) => {
        for (const o of orders) {
          const av = a[o.col] ?? null;
          const bv = b[o.col] ?? null;
          if (av === bv) continue;
          if (av == null) return o.nullsFirst ? -1 : 1;
          if (bv == null) return o.nullsFirst ? 1 : -1;
          return (av < bv ? -1 : 1) * (o.asc ? 1 : -1);
        }
        return 0;
      });
      if (range) rows = rows.slice(range[0], range[1] + 1);
      return { data: rows.map((r) => ({ ...r })), error: null };
    };
    q.maybeSingle = async () => {
      const r = run();
      return { data: (r.data as Row[] | null)?.[0] ?? null, error: null };
    };
    q.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej);
    q.upsert = async (rows: Row | Row[]) => {
      calls.push(`upsert:${table}`);
      if (opts?.failUpsert === table) return { error: { message: "boom" } };
      if (opts?.failUpsertOnce === table && !meta.upsertFailedOnce) {
        meta.upsertFailedOnce = true;
        return { error: { message: "boom-once" } };
      }
      const list = Array.isArray(rows) ? rows : [rows];
      const key = keyOf[table]!;
      tables[table] = tables[table] ?? [];
      for (const r of list) {
        const i = tables[table]!.findIndex((x) => x[key] === r[key]);
        if (i >= 0) tables[table]![i] = { ...tables[table]![i], ...r };
        else tables[table]!.push({ ...r });
      }
      return { error: null };
    };
    q.insert = async (rows: Row | Row[]) => {
      calls.push(`insert:${table}`);
      tables[table] = tables[table] ?? [];
      tables[table]!.push(...(Array.isArray(rows) ? rows : [rows]).map((r) => ({ ...r })));
      return { error: null };
    };
    return q;
  }
  return { sb: { from: (t: string) => query(t) } as never, tables, calls, meta };
}

const ASOF = new Date("2026-12-01T00:00:00Z");
const M = ["m1", "m2", "m3"];
const R = ["r1", "r2"];

function seed(): Tables {
  const ev = (member: string, id: string, type: string, daysAgo: number, cp: string | null, meta: Row = {}) => ({
    id,
    member_id: member,
    event_type: type,
    status: "confirmed",
    occurred_at: new Date(ASOF.getTime() - daysAgo * 86_400_000).toISOString(),
    counterparty_id: cp,
    metadata: meta,
    created_at: new Date(ASOF.getTime() - daysAgo * 86_400_000).toISOString(),
  });
  return {
    trust_events: [
      ev("m1", "e1", "trade_rating_good", 10, "r1"),
      ev("m1", "e2", "trade_rating_good", 200, "r2"),
      ev("m1", "e3", "trade_completed", 40, "r1"),
      ev("m2", "e4", "trade_rating_bad", 5, "r2"),
      ev("m2", "e5", "participation_post", 20, null),
      ev("m3", "e6", "manner_moim_attended", 3, null),
      ev("m3", "e7", "manner_report_confirmed", 400, null),
    ],
    member_trust_snapshots: [
      ...M.map((m, i) => ({ member_id: m, manner_battery_percent: 50, policy_version: "old", calculated_at: `2026-11-2${i}T00:00:00Z` })),
      { member_id: "r1", manner_battery_percent: 80, policy_version: "crew_rep_v2", calculated_at: "2026-11-30T00:00:00Z" },
      { member_id: "r2", manner_battery_percent: 30, policy_version: "crew_rep_v2", calculated_at: "2026-11-30T00:00:00Z" },
    ],
    profiles: [
      ...M.map((id) => ({ id, created_at: "2026-01-01T00:00:00Z", phone_verified: true, trust_score: 50 })),
      { id: "r1", created_at: "2025-01-01T00:00:00Z", phone_verified: true, trust_score: 80 },
      { id: "r2", created_at: "2026-11-25T00:00:00Z", phone_verified: false, trust_score: 30 },
    ],
    user_devices: [
      { id: "d1", user_id: "m1", device_id: "dev-shared" },
      { id: "d2", user_id: "r2", device_id: "dev-shared" },
      { id: "d3", user_id: "r1", device_id: "dev-r1" },
    ],
    user_blocks: [{ id: "b1", user_id: "r2", blocked_user_id: "m2", released_at: null }],
    sanctions: [{ id: "s1", user_id: "r2", sanction_type: "temp_suspend", start_at: "2026-11-01T00:00:00Z", end_at: null, revoked_at: null }],
    transaction_reviews: [
      { id: "t1", reviewer_id: "r1", reviewee_id: "m1", public_review_type: "good" },
      { id: "t2", reviewer_id: "r2", reviewee_id: "m2", public_review_type: "bad" },
      { id: "t3", reviewer_id: "m1", reviewee_id: "r1", public_review_type: "good" },
    ],
    member_trust_score_history: [],
  };
}

/** 저장 시각을 뺀 스냅샷 행 */
function snapOf(tables: Tables, id: string) {
  const row = { ...(tables.member_trust_snapshots!.find((r) => r.member_id === id) as Row) };
  delete row.calculated_at;
  return row;
}

describe("CREW REP 묶음 재계산", () => {
  it("1명 경로와 같은 스냅샷·이력·프로필 값 (평가자가 재계산 대상이 아닐 때)", async () => {
    const one = fakeDb(seed());
    for (const m of M) await recomputeMemberTrustSnapshot(one.sb, m, ASOF, { cause: "daily_recompute" });
    const batch = fakeDb(seed());
    const r = await recomputeCrewRepBatch(batch.sb, M, { asOf: ASOF, cause: "daily_recompute" });
    expect(r.failed).toBe(0);
    expect(r.deferred).toBe(0);
    for (const m of M) {
      expect(snapOf(batch.tables, m)).toEqual(snapOf(one.tables, m));
      const p1 = one.tables.profiles!.find((x) => x.id === m)!.trust_score;
      const p2 = batch.tables.profiles!.find((x) => x.id === m)!.trust_score;
      expect(p2).toEqual(p1);
    }
    const hist = (t: Tables) => t.member_trust_score_history!.map((h) => ({ ...h })).sort((a, b) => String(a.member_id).localeCompare(String(b.member_id)));
    expect(hist(batch.tables)).toEqual(hist(one.tables));
    expect(batch.tables.member_trust_score_history!.length).toBe(3);
  });

  it("묶음 1개 = 읽기 9종 + 스냅샷 1 + 이력 1 (회원 수와 무관) · 1명 경로는 회원마다 반복", async () => {
    const batch = fakeDb(seed());
    await recomputeCrewRepBatch(batch.sb, M, { asOf: ASOF, cause: "daily_recompute" });
    const reads = batch.calls.filter((c) => c.startsWith("select:")).length;
    expect(reads).toBe(10); // 사건 1 · 평가자 7 · 이전 스냅샷 1 · 프로필 점수 1
    expect(batch.calls.filter((c) => c === "upsert:member_trust_snapshots").length).toBe(1);
    expect(batch.calls.filter((c) => c === "insert:member_trust_score_history").length).toBe(1);

    const one = fakeDb(seed());
    for (const m of M) await recomputeMemberTrustSnapshot(one.sb, m, ASOF, { cause: "daily_recompute" });
    expect(one.calls.length).toBeGreaterThan(batch.calls.length);
  });

  it("점수·프로필 값이 그대로면 이력·프로필을 쓰지 않는다", async () => {
    const db = fakeDb(seed());
    await recomputeCrewRepBatch(db.sb, M, { asOf: ASOF, cause: "daily_recompute" });
    db.calls.length = 0;
    await recomputeCrewRepBatch(db.sb, M, { asOf: ASOF, cause: "daily_recompute" });
    expect(db.calls.filter((c) => c.startsWith("insert:")).length).toBe(0);
    expect(db.calls.filter((c) => c.startsWith("update:profiles")).length).toBe(0);
    expect(db.calls.filter((c) => c === "upsert:member_trust_snapshots").length).toBe(1);
  });

  it("시간 상한이 지나면 남은 묶음은 계산하지 않고 deferred 로 센다", async () => {
    const db = fakeDb(seed());
    const r = await recomputeCrewRepBatch(db.sb, M, { asOf: ASOF, cause: "daily_recompute", batchSize: 1, deadlineMs: Date.now() - 1 });
    expect(r.rows.length).toBe(0);
    expect(r.deferred).toBe(3);
  });

  it("묶음 저장이 실패하면 그 묶음은 1명 경로로 다시 계산한다", async () => {
    const db = fakeDb(seed(), { failUpsert: "member_trust_snapshots" });
    const r = await recomputeCrewRepBatch(db.sb, ["m1"], { asOf: ASOF, cause: "daily_recompute" });
    // 1명 경로 upsert 도 같은 가짜 오류 → 실패 1
    expect(r.failed).toBe(1);
    expect(db.calls.filter((c) => c === "upsert:member_trust_snapshots").length).toBe(2);
  });

  it("dryRun 은 아무것도 쓰지 않는다", async () => {
    const db = fakeDb(seed());
    const r = await recomputeCrewRepBatch(db.sb, M, { asOf: ASOF, cause: "policy_migration", dryRun: true });
    expect(r.rows.length).toBe(3);
    expect(db.calls.some((c) => !c.startsWith("select:"))).toBe(false);
  });

  it("전체 재계산 대상 = 스냅샷 없는 최근 사건 회원 먼저, 그다음 계산한 지 오래된 순", async () => {
    const s = seed();
    s.trust_events!.push({
      id: "e9",
      member_id: "m9",
      event_type: "manner_moim_attended",
      status: "confirmed",
      occurred_at: "2026-11-30T00:00:00Z",
      counterparty_id: null,
      metadata: {},
      created_at: "2026-11-30T00:00:00Z",
    });
    s.profiles!.push({ id: "m9", created_at: "2026-01-01T00:00:00Z", phone_verified: true, trust_score: null });
    const db = fakeDb(s);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await recomputeAllCrewRep(db.sb, { cause: "daily_recompute", asOf: ASOF });
    spy.mockRestore();
    expect(r.rows.map((x) => x.memberId)).toEqual(["m9", "m1", "m2", "m3", "r1", "r2"]);
    expect(r.members).toBe(6);
    expect(r.deferred).toBe(0);
  });

  it("묶음 저장이 한 번 실패하면 1명 경로로 다시 계산해 성공한다(결과 같음)", async () => {
    const ok = fakeDb(seed());
    await recomputeCrewRepBatch(ok.sb, M, { asOf: ASOF, cause: "daily_recompute" });
    const db = fakeDb(seed(), { failUpsertOnce: "member_trust_snapshots" });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await recomputeCrewRepBatch(db.sb, M, { asOf: ASOF, cause: "daily_recompute" });
    spy.mockRestore();
    expect(r.failed).toBe(0);
    expect(r.rows.map((x) => x.memberId)).toEqual(M);
    for (const m of M) expect(snapOf(db.tables, m)).toEqual(snapOf(ok.tables, m));
  });

  it("평가자·회원이 많아도 `.in()` 한 번에 100개를 넘지 않고, 1000행 넘는 사건도 끝까지 읽는다", async () => {
    const s = seed();
    const members = Array.from({ length: 150 }, (_, i) => `mm${String(i).padStart(3, "0")}`);
    for (const m of members) {
      s.member_trust_snapshots!.push({ member_id: m, manner_battery_percent: 50, policy_version: "old", calculated_at: null });
      s.profiles!.push({ id: m, created_at: "2026-01-01T00:00:00Z", phone_verified: true, trust_score: 50 });
      for (let k = 0; k < 8; k++) {
        const rater = `rr${String((members.indexOf(m) * 8 + k) % 300).padStart(3, "0")}`;
        s.trust_events!.push({
          id: `${m}-e${k}`,
          member_id: m,
          event_type: "trade_rating_good",
          status: "confirmed",
          occurred_at: new Date(ASOF.getTime() - (k + 1) * 31 * 86_400_000).toISOString(),
          counterparty_id: rater,
          metadata: {},
          created_at: "2026-01-01T00:00:00Z",
        });
      }
    }
    const one = fakeDb(s);
    for (const m of members.slice(0, 3)) await recomputeMemberTrustSnapshot(one.sb, m, ASOF, { cause: "daily_recompute" });
    const db = fakeDb(s);
    const r = await recomputeCrewRepBatch(db.sb, members, { asOf: ASOF, cause: "daily_recompute" });
    expect(r.failed).toBe(0);
    expect(r.rows.length).toBe(150);
    expect(db.meta.maxIn).toBeLessThanOrEqual(100);
    // 사건 1,200행(150×8) — 페이지로 끝까지 읽어 1명 경로와 같은 결과
    for (const m of members.slice(0, 3)) expect(snapOf(db.tables, m)).toEqual(snapOf(one.tables, m));
  });

  it("되돌림(1명 경로) 중에도 시간 상한을 지킨다", async () => {
    const db = fakeDb(seed(), { failUpsert: "member_trust_snapshots" });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let now = 1_000;
    const dn = vi.spyOn(Date, "now").mockImplementation(() => (now += 1_000));
    const r = await recomputeCrewRepBatch(db.sb, M, { asOf: ASOF, cause: "daily_recompute", deadlineMs: 2_500 });
    dn.mockRestore();
    spy.mockRestore();
    expect(r.deferred).toBeGreaterThan(0);
    expect(r.failed + r.rows.length + r.deferred).toBe(3);
  });

  it("같은 회원이 목록에 두 번 와도 한 번만 계산·저장한다", async () => {
    const db = fakeDb(seed());
    const r = await recomputeCrewRepBatch(db.sb, ["m1", "m2", "m1"], { asOf: ASOF, cause: "daily_recompute" });
    expect(r.rows.map((x) => x.memberId)).toEqual(["m1", "m2"]);
    expect(db.tables.member_trust_snapshots!.filter((x) => x.member_id === "m1").length).toBe(1);
  });
});
