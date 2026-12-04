/**
 * 어드민 재감사 v2 §2-3 — 만료 후보는 거름 조건(제외 유형·기한)을 LIMIT 안쪽에서 건다.
 * 예전: 오래된 5,000행을 먼저 자른 뒤 걸러, 제외 유형 행이 5,000을 채우면 기한 지난 적립이 영원히 창 밖에 남았다.
 * §2-2 — 「만료일 없는 적립 수」(제외 유형이 아닌 양수 적립 중 expires_at 없음) 세기.
 */
import { describe, expect, it, vi } from "vitest";
import { countPointLedgerMissingExpiry, simulatePointExpireDb } from "@/lib/points/point-expire-db";
import type { PointExpirePolicy } from "@/lib/types/point-expire";

type Row = Record<string, unknown>;

/** PostgREST 사슬을 적힌 순서 그대로 메모리 행에 적용 — limit 은 그때까지 거른 행에만 걸린다 */
function memorySb(tables: Record<string, Row[]>) {
  const calls: string[] = [];
  const from = (table: string) => {
    calls.push(table);
    let rows = [...(tables[table] ?? [])];
    let head = false;
    const b: Record<string, unknown> = {};
    const val = (v: unknown) => (v == null ? null : v);
    Object.assign(b, {
      select: (_c?: string, o?: { head?: boolean; count?: string }) => ((head = Boolean(o?.head)), b),
      gt: (c: string, v: number) => ((rows = rows.filter((r) => Number(r[c]) > v)), b),
      lte: (c: string, v: string) => ((rows = rows.filter((r) => r[c] != null && String(r[c]) <= v)), b),
      is: (c: string, v: null) => ((rows = rows.filter((r) => val(r[c]) === v)), b),
      not: (c: string, op: string, v: unknown) => {
        if (op === "is") rows = rows.filter((r) => val(r[c]) !== v);
        else if (op === "in") {
          const list = String(v).replace(/^\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, "")).filter(Boolean);
          rows = rows.filter((r) => !list.includes(String(r[c])));
        } else throw new Error(`op ${op}`);
        return b;
      },
      in: (c: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[c]))), b),
      eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), b),
      order: (c: string, o?: { ascending?: boolean }) => (
        (rows = rows.sort((x, y) => String(x[c]).localeCompare(String(y[c])) * (o?.ascending === false ? -1 : 1))), b
      ),
      limit: (n: number) => ((rows = rows.slice(0, n)), b),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(head ? { count: rows.length, data: null, error: null } : { data: rows, error: null }).then(res, rej),
    });
    return b;
  };
  return { sb: { from } as never, calls };
}

const policy: PointExpirePolicy = {
  id: "p1",
  policyName: "기본",
  isActive: true,
  expireAfterDays: 365,
  excludeEntryTypes: ["charge", "admin_adjust"],
  allowUserView: true,
  autoExpireEnabled: true,
  runCycle: "daily",
  updatedAt: "2026-01-01T00:00:00Z",
} as PointExpirePolicy;

function ledger(n: number, over: Partial<Row>, prefix: string): Row[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}${String(i).padStart(5, "0")}`,
    user_id: "u1",
    amount: 10,
    entry_type: "reward",
    expires_at: "2026-01-01T00:00:00.000Z",
    expired_amount: null,
    created_at: `2025-01-01T00:00:${String(i % 60).padStart(2, "0")}.${String(i).padStart(6, "0")}Z`,
    ...over,
  }));
}

describe("만료 후보 창 (§2-3)", () => {
  it("오래된 제외 유형 5,001행(적립 때 만료일 없음) + 기한 지난 적립 1행 → 그 1행이 후보", async () => {
    const rows = [
      ...ledger(5001, { entry_type: "charge", expires_at: null }, "a"),
      ...ledger(1, { created_at: "2025-06-01T00:00:00.000Z" }, "z"),
    ];
    const { sb } = memorySb({ point_ledger: rows, profiles: [{ id: "u1", nickname: "n" }] });
    const sim = await simulatePointExpireDb(sb, "2026-12-05", policy);
    expect(sim!.items.map((i) => i.ledgerEntryId)).toEqual(["z00000"]);
  });

  it("만료일은 적립 때 정한 값이 기준 — 지금 정책 제외 목록에 있는 유형이어도 만료일이 있으면 후보 (병합 전 재감사 결함 3)", async () => {
    const rows = ledger(1, { entry_type: "charge" }, "c");
    const { sb } = memorySb({ point_ledger: rows, profiles: [{ id: "u1", nickname: "n" }] });
    const sim = await simulatePointExpireDb(sb, "2026-12-05", policy);
    expect(sim!.items.map((i) => i.ledgerEntryId)).toEqual(["c00000"]);
  });

  it("오래된 아직 기한 안 된 5,001행 + 기한 지난 1행 → 그 1행이 후보", async () => {
    const rows = [
      ...ledger(5001, { expires_at: "2099-01-01T00:00:00.000Z" }, "a"),
      ...ledger(1, { created_at: "2025-06-01T00:00:00.000Z" }, "z"),
    ];
    const { sb } = memorySb({ point_ledger: rows, profiles: [] });
    const sim = await simulatePointExpireDb(sb, "2026-12-05", policy);
    expect(sim!.items.map((i) => i.ledgerEntryId)).toEqual(["z00000"]);
  });

  it("withNicknames:false 면 회원 이름을 읽지 않는다", async () => {
    const { sb, calls } = memorySb({ point_ledger: ledger(2, {}, "a"), profiles: [] });
    const sim = await simulatePointExpireDb(sb, "2026-12-05", policy, { withNicknames: false });
    expect(sim!.items).toHaveLength(2);
    expect(calls).toEqual(["point_ledger"]);
  });
});

describe("만료일 없는 적립 수 (§2-2)", () => {
  it("DB 단일 규칙 함수 point_ledger_missing_expiry_count 로 센다 — TS 가 정책 제외 목록을 따로 해석하지 않는다", async () => {
    const rpc = vi.fn(async () => ({ data: 3, error: null }));
    expect(await countPointLedgerMissingExpiry({ rpc } as never)).toBe(3);
    expect(rpc).toHaveBeenCalledWith("point_ledger_missing_expiry_count");
  });
  it("못 세면 null", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { message: "x" } }));
    expect(await countPointLedgerMissingExpiry({ rpc } as never)).toBeNull();
  });
});
