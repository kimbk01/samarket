/**
 * 재감사 v2 §5-8 — GET /api/admin/store-fee-policies/overview (예산 10 · 운영 7일 11.67/요청 초과).
 * 화면 라벨용 매장 이름 읽기(`stores` .in)를 따로 하던 것을, 검증 표본(store_sale_fee_obligations — stores FK 있음,
 * 2026-12-04 운영 pg_constraint 조회)은 같은 쿼리에 매장 이름을 붙여 받고, FK 없는 정책 행(예약·최근 변경)의 매장만 따로 읽는다.
 * 운영 2026-12-04 조회: 예약·최근 변경 60건 중 매장 개별 정책 0건 → 운영에서는 매장 읽기 0번.
 * 응답은 예전과 같아야 한다 — 스냅샷은 고치기 전 라우트로 만든 값.
 */
import "@/lib/i18n/admin-catalog";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { makeMemorySupabase, type MemRow } from "./helpers/postgrest-memory-fake";

const S1 = "00000000-0000-4000-8000-0000000000a1";
const S2 = "00000000-0000-4000-8000-0000000000a2";
const S3 = "00000000-0000-4000-8000-0000000000a3";
const C1 = "00000000-0000-4000-8000-0000000000c1";

const policy = (over: Partial<MemRow>): MemRow => ({
  policy_name: "p",
  store_id: null,
  category_id: null,
  topic_id: null,
  fee_percent: 10,
  fixed_fee: 0,
  delivery_fee_mode: "none",
  delivery_fee_percent: 0,
  is_active: true,
  is_archived: false,
  starts_at: "2026-01-01T00:00:00Z",
  ends_at: null,
  priority: 100,
  memo: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...over,
});

function tables(withStorePolicies: boolean): Record<string, MemRow[]> {
  const policies = [
    policy({ id: "pol-default", policy_name: "Default", updated_at: "2026-11-01T00:00:00Z" }),
    policy({ id: "pol-cat", policy_name: "Food", category_id: C1, fee_percent: 8, updated_at: "2026-11-02T00:00:00Z" }),
  ];
  if (withStorePolicies) {
    policies.push(
      policy({ id: "pol-s2-future", store_id: S2, starts_at: "2099-01-01T00:00:00Z", updated_at: "2026-11-03T00:00:00Z" }),
      policy({ id: "pol-s3", store_id: S3, fee_percent: 5, updated_at: "2026-11-04T00:00:00Z" })
    );
  }
  const snap = (pct: number) => ({
    commission_base_php: 1000,
    fee_percent: pct,
    platform_fee_php: pct * 10,
    fixed_fee_php: 0,
    delivery_income_php: 0,
    delivery_fee_php: 0,
    fee_due_php: pct * 10,
    policy: { fee_percent: pct, fixed_fee: 0, delivery_fee_mode: "none" },
    policy_id: "pol-cat",
  });
  return {
    store_fee_policies: policies,
    store_categories: [{ id: C1, name: "Food", name_en: "Food", slug: "food", is_active: true }],
    store_topics: [],
    stores: [
      { id: S1, store_name: "Store One" },
      { id: S2, store_name: "Store Two" },
      { id: S3, store_name: "Store Three" },
    ],
    // 매장 이름 붙여 받기(embed) 흉내 — 가짜는 select 칸을 무시하므로 행에 미리 넣는다
    store_sale_fee_obligations: [
      { id: "ob-1", store_id: S1, order_id: "o-1", confirmed_revenue_php: 1000, fee_due_minor: 8000, original_fee_due_minor: 8000, fee_snapshot: snap(8), status: "due", created_at: "2026-11-10T00:00:00Z", store: { store_name: "Store One" } },
      { id: "ob-2", store_id: S2, order_id: "o-2", confirmed_revenue_php: 1000, fee_due_minor: 9000, original_fee_due_minor: 9000, fee_snapshot: snap(8), status: "due", created_at: "2026-11-09T00:00:00Z", store: { store_name: "Store Two" } },
      { id: "ob-3", store_id: S1, order_id: "o-3", confirmed_revenue_php: 1000, fee_due_minor: 0, original_fee_due_minor: 0, fee_snapshot: null, status: "due", created_at: "2026-11-11T00:00:00Z", store: { store_name: "Store One" } },
    ],
  };
}

let mem: ReturnType<typeof makeMemorySupabase>;
/** 가드 호출 계수 — 재감사 v2 §5-8 잔여: 예전에는 isRouteAdmin + requireAdminApiActor 2중(요청마다 로그인·운영자 확인 2번) */
const guardCalls = { isRouteAdmin: 0, requireAdminApiActor: 0, requireAdminApiUser: 0 };
vi.mock("@/lib/auth/is-route-admin", () => ({
  isRouteAdmin: async () => {
    guardCalls.isRouteAdmin += 1;
    return true;
  },
}));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminApiActor: async () => {
    guardCalls.requireAdminApiActor += 1;
    return { ok: true, actor: { userId: "u", isSuperAdmin: true } };
  },
}));
vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: async () => {
    guardCalls.requireAdminApiUser += 1;
    return { ok: true, userId: "u", profile: { id: "u" }, membership: { role: "super_admin", admin_tier: null } };
  },
}));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => mem.sb }));

async function run(withStorePolicies: boolean, query = "") {
  guardCalls.isRouteAdmin = 0;
  guardCalls.requireAdminApiActor = 0;
  guardCalls.requireAdminApiUser = 0;
  mem = makeMemorySupabase({
    tables: tables(withStorePolicies),
    rpc: {
      admin_store_fee_store_page: () => ({ data: { total: 0, rows: [] }, error: null }),
      admin_store_fee_active_policy_json: () => ({ data: null, error: null }),
      admin_store_fee_overview_summary: () => ({
        data: { stores_total: 2, applied_category: 2, categories: { [C1]: { store_count: 2 } } },
        error: null,
      }),
    },
  });
  const { GET } = await import("@/app/api/admin/store-fee-policies/overview/route");
  const res = await GET(new Request(`http://x/api/admin/store-fee-policies/overview${query}`));
  return { body: await res.json(), calls: mem.calls, guards: { ...guardCalls } };
}

const SNAPSHOT = path.join(__dirname, "fixtures/admin-store-fee-overview-snapshot.json");

describe("GET store-fee-policies/overview — 매장 이름 읽기 줄이기 (§5-8)", () => {
  it("응답이 고치기 전과 같다 (매장 개별 정책 있음·없음)", async () => {
    const both = { without: (await run(false)).body, with: (await run(true)).body };
    if (process.env.WRITE_ADMIN_STORE_FEE_SNAPSHOT === "1" || !existsSync(SNAPSHOT)) {
      writeFileSync(SNAPSHOT, `${JSON.stringify(both, null, 2)}\n`);
    }
    expect(both).toEqual(JSON.parse(readFileSync(SNAPSHOT, "utf8")));
  });

  it("예약·최근 변경에 매장 개별 정책이 없으면(운영 현재) stores 읽기 0번 · DB 호출 7번", async () => {
    const { calls } = await run(false);
    expect(calls.filter((c) => c.name === "stores")).toHaveLength(0);
    expect(calls).toHaveLength(7);
  });

  it("매장 개별 정책이 있으면 표본에 없는 그 매장만 읽는다 (표본 매장 S2 는 다시 읽지 않음)", async () => {
    const { calls } = await run(true);
    const storeReads = calls.filter((c) => c.name === "stores");
    expect(storeReads).toHaveLength(1);
    expect(storeReads[0].ops.find(([op]) => op === "in")?.[1][1]).toEqual([S3]);
  });

  it("관리자 확인은 공통 가드 1번 — 개요·매장 탭 모두 (2중 가드 금지)", async () => {
    for (const q of ["", "?section=stores"]) {
      const { guards } = await run(false, q);
      expect(guards.isRouteAdmin, q).toBe(0);
      expect(guards.requireAdminApiActor, q).toBe(0);
      expect(guards.requireAdminApiUser, q).toBe(1);
    }
  });
});
