/**
 * @vitest-environment node
 * 광고 설계 v4 — 수정 작업자 G3 (독립 감사 결함 4건 · Owner 「모든 부분을 결함이 없도록, 결정은 권장안으로」 2026-12-01)
 * 1) 자리 순서 저장 — 한 줄씩 조건부 갱신(중간 409 = 앞 행만 바뀜 · 순서 값 겹침) → 표마다 DB 함수 한 번(전부 또는 하나도 안 씀)
 * 2) 회원 피드 배너 갱신 상한 — 라우트의 먼저 읽기 검사(다른 키 두 요청이 함께 통과) → DB 갱신 함수 안(캠페인 잠금 뒤)
 * 3) 관리자 무료 연장 — 한 번 누를 때만 상한(여러 번 누르면 끝없이) → 처음 종료일 + 연장 최대 일수 누적 상한 · 미리보기 = 남은 날
 * 4) 홈 배너·인트로 소재 삭제 — 바로 완전 삭제 → 삭제 표시 → 삭제됨 목록 → 되살리기 / 영구 삭제 · 고객 화면·최대 10개에서 빠짐
 * 각 묶음 첫 시험은 고치기 전 동작(실패)을 재현한다.
 */
import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const MIGRATION = "supabase/migrations/20271201180000_ads_v4_atomic_fixes.sql";
const ROLLBACK = "supabase/rollback/20271201180000_ads_v4_atomic_fixes_rollback.sql";

const gateRef = { ok: true };
const auditCalls: Record<string, unknown>[] = [];
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: vi.fn(async () =>
    gateRef.ok
      ? { ok: true, actor: { userId: "admin-1" } }
      : { ok: false, response: new Response(JSON.stringify({ ok: false }), { status: 403 }) }
  ),
}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({
  appendAdminRouteAudit: vi.fn(async (_sb: unknown, _req: unknown, input: Record<string, unknown>) => {
    auditCalls.push(input);
  }),
}));

/* ───────── 작은 메모리 표 (PostgREST 문법 일부) ───────── */

type Row = Record<string, unknown>;
type Db = Record<string, Row[]>;
type Err = { code?: string; message?: string } | null;

function fakeDb(db: Db, opts: { missingColumns?: Record<string, string[]>; rpc?: (fn: string, args: Row) => Promise<unknown> } = {}) {
  const calls: { table: string; op: string; patch?: Row }[] = [];
  function q(table: string) {
    const filters: ((r: Row) => boolean)[] = [];
    let op: "select" | "update" | "delete" = "select";
    let patch: Row = {};
    let single: "one" | "maybe" | null = null;
    let limitN: number | null = null;
    let missing: string | null = null;
    const miss = (col: string) => {
      if ((opts.missingColumns?.[table] ?? []).includes(col)) missing = col;
    };
    const run = async (): Promise<{ data: unknown; error: Err }> => {
      if (missing) return { data: null, error: { code: "42703", message: `column ${table}.${missing} does not exist` } };
      const rows = (db[table] ??= []);
      const hit = rows.filter((r) => filters.every((f) => f(r)));
      calls.push({ table, op, ...(op === "update" ? { patch } : {}) });
      if (op === "update") for (const r of hit) Object.assign(r, patch);
      if (op === "delete") db[table] = rows.filter((r) => !hit.includes(r));
      let out = hit.map((r) => ({ ...r }));
      if (limitN != null) out = out.slice(0, limitN);
      if (single) return { data: out[0] ?? null, error: null };
      return { data: out, error: null };
    };
    const chain = {
      select: () => chain,
      eq: (c: string, v: unknown) => (miss(c), filters.push((r) => String(r[c]) === String(v)), chain),
      in: (c: string, vs: unknown[]) => (filters.push((r) => vs.map(String).includes(String(r[c]))), chain),
      is: (c: string, v: null) => (miss(c), filters.push((r) => (r[c] ?? null) === v), chain),
      not: (c: string, _o: string, v: null) => (miss(c), filters.push((r) => (r[c] ?? null) !== v), chain),
      order: () => chain,
      limit: (n: number) => ((limitN = n), chain),
      update: (p: Row) => ((op = "update"), (patch = p), chain),
      delete: () => ((op = "delete"), chain),
      maybeSingle: () => ((single = "maybe"), run()),
      single: () => ((single = "one"), run()),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => run().then(res, rej),
    };
    return chain;
  }
  const sb = {
    from: (t: string) => q(t),
    rpc: async (fn: string, args: Row) => {
      if (!opts.rpc) return { data: null, error: { code: "PGRST202", message: "function not found" } };
      return opts.rpc(fn, args);
    },
    storage: { from: () => ({ remove: async () => ({ error: null }), getPublicUrl: (p: string) => ({ data: { publicUrl: `https://cdn/${p}` } }) }) },
  };
  return { sb: sb as never, calls };
}

/** DB 함수 `admin_ads_placement_reorder` 와 같은 규칙의 가짜 — 잠금 뒤 읽은 값 전부 대조 → 전부 쓰기 / 하나도 안 쓰기 */
function reorderRpc(db: Db, col: string) {
  return async (fn: string, args: Row) => {
    if (fn !== "admin_ads_placement_reorder") throw new Error(fn);
    const rows = db[String(args.p_table)] ?? [];
    const items = args.p_items as { id: string; expected: number | null; value: number }[];
    for (const it of items) {
      const r = rows.find((x) => x.id === it.id);
      if (!r) return { data: { ok: false, error: "not_found" }, error: null };
      if ((r[col] ?? null) !== it.expected) return { data: { ok: false, error: "stale_order" }, error: null };
    }
    const before: Row = {};
    const after: Row = {};
    for (const it of items) {
      const r = rows.find((x) => x.id === it.id)!;
      if (r[col] === it.value) continue;
      before[it.id] = r[col];
      after[it.id] = it.value;
      r[col] = it.value;
    }
    return { data: { ok: true, before, after }, error: null };
  };
}

const orderReq = () => new NextRequest("http://x/api/admin/ads-console/placements/order", { method: "POST" });

beforeEach(() => {
  gateRef.ok = true;
  auditCalls.length = 0;
});

/* ───────────────────────── 1) 순서 저장 ───────────────────────── */

describe("1) 자리 순서 저장 — 표마다 한 트랜잭션", () => {
  it("[고치기 전 재현] 한 줄씩 조건부 갱신은 중간에 다른 저장이 끼면 앞 행만 바뀌고 순서 값이 겹친다", () => {
    // 예전 writeNumericOrder 그대로의 순서: ① 읽은 값 전부 대조(통과) ② 행마다 「읽은 값일 때만」 갱신, 0행이면 409 로 멈춤.
    // 위가 먼저 c → b → a 로 바꾸려는 중, c 를 쓴 직후 다른 관리자가 b 를 저장한다.
    const rows = [
      { id: "a", priority: 30 },
      { id: "b", priority: 20 },
      { id: "c", priority: 10 },
    ];
    const read = new Map(rows.map((r) => [r.id, r.priority]));
    const next = new Map([
      ["c", 30],
      ["b", 20],
      ["a", 10],
    ]);
    let status = 200;
    for (const id of ["c", "b", "a"]) {
      const r = rows.find((x) => x.id === id)!;
      if (r.priority === next.get(id)) continue;
      if (r.priority !== read.get(id)) {
        status = 409;
        break;
      }
      r.priority = next.get(id)!;
      if (id === "c") rows.find((x) => x.id === "b")!.priority = 21; // 끼어든 다른 저장
    }
    expect(status).toBe(409);
    // 409 인데 c 는 이미 30 — a 와 c 가 같은 30(순서 값 겹침)인 반쪽 순서가 남는다
    expect(rows.map((r) => r.priority)).toEqual([30, 21, 30]);
  });

  it("고친 뒤: 저장은 DB 함수 한 번(모든 행) — 표를 한 줄씩 고치지 않는다", async () => {
    const db: Db = { platform_popup_campaigns: [{ id: "a", priority: 9 }, { id: "b", priority: 4 }, { id: "c", priority: 1 }] };
    const rpc = vi.fn(reorderRpc(db, "priority"));
    const { sb, calls } = fakeDb(db, { rpc });
    const { savePlacementOrder } = await import("@/lib/admin/ads-console/placements/server/save-placement-order");
    const res = await savePlacementOrder(orderReq(), sb, {
      spot: "app_popup",
      target: "HOME",
      revision: null,
      items: [
        { id: "c", expected: 1 },
        { id: "b", expected: 4 },
        { id: "a", expected: 9 },
      ],
    });
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][1]).toMatchObject({
      p_table: "platform_popup_campaigns",
      p_items: [
        { id: "c", expected: 1, value: 9 },
        { id: "b", expected: 4, value: 4 },
        { id: "a", expected: 9, value: 1 },
      ],
    });
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
    expect(db.platform_popup_campaigns.map((r) => r.priority)).toEqual([1, 4, 9]);
    expect(auditCalls).toHaveLength(1);
  });

  it("고친 뒤: 한 행이라도 읽은 값과 다르면 409 · 어느 행도 바뀌지 않음 · 감사 없음", async () => {
    const db: Db = { my_page_banners: [{ id: "a", priority: 1 }, { id: "b", priority: 2 }, { id: "c", priority: 99 }] };
    const { sb } = fakeDb(db, { rpc: reorderRpc(db, "priority") });
    const { savePlacementOrder } = await import("@/lib/admin/ads-console/placements/server/save-placement-order");
    const res = await savePlacementOrder(orderReq(), sb, {
      spot: "app_my_banner",
      target: "",
      revision: null,
      items: [
        { id: "c", expected: 3 },
        { id: "a", expected: 1 },
        { id: "b", expected: 2 },
      ],
    });
    expect(res.status).toBe(409);
    expect(db.my_page_banners.map((r) => r.priority)).toEqual([1, 2, 99]);
    expect(auditCalls).toHaveLength(0);
  });

  it("DB 함수가 아직 없으면 503 order_function_missing · 한 줄씩 쓰는 예전 경로로 돌아가지 않는다", async () => {
    const db: Db = { platform_popup_campaigns: [{ id: "a", priority: 1 }, { id: "b", priority: 2 }] };
    const { sb, calls } = fakeDb(db);
    const { savePlacementOrder } = await import("@/lib/admin/ads-console/placements/server/save-placement-order");
    const res = await savePlacementOrder(orderReq(), sb, {
      spot: "app_popup",
      target: "HOME",
      revision: null,
      items: [
        { id: "a", expected: 1 },
        { id: "b", expected: 2 },
      ],
    });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("order_function_missing");
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("인트로 순서도 DB 함수 한 번 (판 = updated_at) · 판이 다르면 409 stale_order", async () => {
    const rpc = vi.fn(async (_fn: string, args: Row) => {
      const items = args.p_items as { id: string; expected_updated_at: string; sort_order: number }[];
      return items.some((i) => i.id === "x2" && i.expected_updated_at !== "2026-12-01T00:00:00.000Z")
        ? { data: { ok: false, error: "stale_revision" }, error: null }
        : { data: { ok: true, before: { x1: 20 }, after: { x1: 10 } }, error: null };
    });
    const { reorderLaunchIntroPoolCreatives } = await import("@/lib/launch-intro/pool-server");
    const ok = await reorderLaunchIntroPoolCreatives({ rpc } as never, [
      { id: "x1", expectedUpdatedAt: "2026-12-01T00:00:00.000Z", sortOrder: 10 },
      { id: "x2", expectedUpdatedAt: "2026-12-01T00:00:00.000Z", sortOrder: 20 },
    ]);
    expect(ok).toEqual({ ok: true, before: { x1: 20 }, after: { x1: 10 } });
    expect(rpc).toHaveBeenCalledWith("admin_launch_intro_reorder", {
      p_items: [
        { id: "x1", expected_updated_at: "2026-12-01T00:00:00.000Z", sort_order: 10 },
        { id: "x2", expected_updated_at: "2026-12-01T00:00:00.000Z", sort_order: 20 },
      ],
    });
    const stale = await reorderLaunchIntroPoolCreatives({ rpc } as never, [
      { id: "x2", expectedUpdatedAt: "2026-11-30T00:00:00.000Z", sortOrder: 10 },
    ]);
    expect(stale).toMatchObject({ ok: false, error: "stale_revision", status: 409 });
    const missing = await reorderLaunchIntroPoolCreatives(
      { rpc: async () => ({ data: null, error: { code: "PGRST202" } }) } as never,
      [{ id: "x2", expectedUpdatedAt: "x", sortOrder: 1 }]
    );
    expect(missing).toMatchObject({ ok: false, error: "order_function_missing", status: 503 });
  });

  it("마이그레이션(구조 확인): 잠금 → 전부 대조 → 쓰기 순서 · 권한 · ASCII", () => {
    const sql = read(MIGRATION);
    expect(sql).not.toMatch(/[^\x00-\x7F]/);
    for (const [fn, table, col] of [
      ["admin_ads_placement_reorder", "platform_popup_campaigns", "priority"],
      ["admin_ads_placement_reorder", "my_page_banners", "priority"],
      ["admin_ads_placement_reorder", "store_banner_ad_campaigns", "sort_order"],
    ] as const) {
      const body = sql.slice(sql.indexOf(`FUNCTION public.${fn}`));
      const lock = body.indexOf(`PERFORM 1 FROM public.${table} t WHERE t.id = ANY (v_ids) ORDER BY t.id FOR UPDATE`);
      const check = body.indexOf(`WHERE t.${col} IS DISTINCT FROM i.expected`, lock);
      const write = body.indexOf(`UPDATE public.${table} t SET ${col} = i.value`, check);
      expect(lock).toBeGreaterThan(0);
      expect(check).toBeGreaterThan(lock);
      expect(write).toBeGreaterThan(check);
    }
    for (const sig of ["admin_ads_placement_reorder(text, jsonb)", "admin_launch_intro_reorder(jsonb)"]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${sig} TO service_role;`);
    }
    expect((sql.match(/SECURITY DEFINER\nSET search_path TO 'public'/g) ?? []).length).toBeGreaterThanOrEqual(4);
    const rb = read(ROLLBACK);
    expect(rb).toContain("DROP FUNCTION IF EXISTS public.admin_ads_placement_reorder(text, jsonb);");
    expect(rb).toContain("DROP COLUMN IF EXISTS deleted_at;");
  });
});

/* ───────────────────────── 2) 회원 갱신 상한 ───────────────────────── */

describe("2) 회원 피드 배너 갱신 상한 — 결제 트랜잭션 안", () => {
  it("[고치기 전 재현] 라우트의 먼저 읽기 검사: 다른 키 두 요청이 같은 「지금까지 0일」을 보고 둘 다 통과 → 상한 30일인데 40일", async () => {
    const { feedAdRenewWithinMax } = await import("@/lib/admin/ads-console/extend-limits");
    const snapshotRenewed = 0; // 두 요청이 동시에 읽은 값
    const a = feedAdRenewWithinMax(snapshotRenewed, 20, 30);
    const b = feedAdRenewWithinMax(snapshotRenewed, 20, 30);
    expect(a && b).toBe(true);
    expect(snapshotRenewed + 20 + 20).toBeGreaterThan(30);
  });

  it("고친 뒤: 라우트는 먼저 읽기 검사 없이 DB 함수만 — 동시에 두 번 와도(캠페인 잠금 차례) 한 건만 통과, 다른 건 409 renew_max_exceeded", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth/api-session", () => ({ requireAuthenticatedUserIdStrict: async () => ({ ok: true, userId: "u1" }) }));
    vi.doMock("@/lib/ads/sanctions/purchase-gate", () => ({ blockIfAdRestricted: async () => null }));
    // DB 함수 `member_feed_ad_renew_v2`(20271201180000) 규칙: 캠페인 잠금(차례) → 지금까지 갱신 일수 + 이번 일수 ≤ 최대
    let renewed = 0;
    let lock: Promise<void> = Promise.resolve();
    const rpc = vi.fn(async (_fn: string, args: Row) => {
      const prev = lock;
      let release!: () => void;
      lock = new Promise((r) => (release = r));
      await prev;
      try {
        await new Promise((r) => setTimeout(r, 5));
        if (renewed + Number(args.p_expected_days) > 30) {
          return { data: { ok: false, error: "renew_max_exceeded", max_days: 30, renewed_days: renewed }, error: null };
        }
        renewed += Number(args.p_expected_days);
        return { data: { ok: true, campaign_id: args.p_campaign, end_at: "2027-01-01T00:00:00Z", point_cost: 100 }, error: null };
      } finally {
        release();
      }
    });
    const { sb } = fakeDb({ point_ledger: [] }, { rpc });
    vi.doMock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => sb }));
    const { POST } = await import("@/app/api/me/feed-ad-campaigns/[id]/renew/route");
    const call = (key: string) =>
      POST(
        new NextRequest("http://x/api/me/feed-ad-campaigns/c1/renew", {
          method: "POST",
          body: JSON.stringify({ productId: "p20", idempotencyKey: key, expectedCost: 100, expectedDurationDays: 20 }),
        }),
        { params: Promise.resolve({ id: "c1" }) }
      );
    const [r1, r2] = await Promise.all([call("k1"), call("k2")]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
    const bad = r1.status === 409 ? await r1.json() : await r2.json();
    expect(bad).toEqual({ ok: false, error: "renew_max_exceeded", maxDays: 30, renewedDays: 20 });
    expect(renewed).toBe(20);
    expect(rpc).toHaveBeenCalledTimes(2);
    vi.doUnmock("@/lib/auth/api-session");
    vi.doUnmock("@/lib/ads/sanctions/purchase-gate");
    vi.doUnmock("@/lib/supabase/try-supabase-server");
  });

  it("마이그레이션(구조 확인): 상한 검사는 캠페인 잠금 뒤 · 포인트 차감 전 · 오류 코드 renew_max_exceeded", () => {
    const sql = read(MIGRATION);
    const fn = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.member_feed_ad_renew_v2"));
    const lock = fn.indexOf("from public.feed_ad_campaigns where id = p_campaign for update");
    const cap = fn.indexOf("'error', 'renew_max_exceeded'");
    const spend = fn.indexOf("public.spend_user_points(");
    expect(lock).toBeGreaterThan(0);
    expect(cap).toBeGreaterThan(lock);
    expect(spend).toBeGreaterThan(cap);
    expect(fn).toContain("v_max := coalesce(v_prod.extend_max_days, 90);");
    // 원장 설명 글자는 그대로(유니코드 탈출 표기) — 「피드 배너 연장 — %s일 (%sP)」
    const lit = fn.match(/format\(U&'([^']*)'/)![1];
    expect(lit.replace(/\\([0-9A-F]{4})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)))).toBe("피드 배너 연장 — %s일 (%sP)");
    // 라우트에 먼저 읽기 검사가 남아 있지 않다
    expect(read("app/api/me/feed-ad-campaigns/[id]/renew/route.ts")).not.toContain("feed_ad_request_renewals");
  });
});

/* ───────────────────────── 3) 관리자 무료 연장 누적 상한 ───────────────────────── */

const DAY = 86_400_000;

function feedDb(over: Partial<Row> = {}): Db {
  const start = Date.now() - 2 * DAY;
  return {
    feed_ad_campaigns: [
      {
        id: "c1",
        status: "active",
        start_at: new Date(start).toISOString(),
        end_at: new Date(start + 7 * DAY).toISOString(),
        request_id: "r1",
        paused_seconds_total: 0,
        ...over,
      },
    ],
    feed_ad_requests: [{ id: "r1", campaign_id: "c1", product_id: "p7", duration_days: 7 }],
    feed_ad_products: [{ id: "p7", extend_max_days: 30 }],
    feed_ad_request_renewals: [],
  };
}

describe("3) 관리자 무료 연장 — 처음 종료일 + 연장 최대 일수 누적", () => {
  const ext = async (sb: never, days: number) => {
    const { adminCompensateExtendFeedAdCampaign } = await import("@/lib/ads/admin-compensate-extend-feed-ad-campaign");
    return adminCompensateExtendFeedAdCampaign(sb, { adminUserId: "admin-1", campaignId: "c1", requestedDays: days, reason: "보상" });
  };

  it("[고치기 전 재현] 예전 규칙(한 번에 최대 일수까지)은 20일을 두 번 누르면 둘 다 통과 → 30일 상한을 넘어 40일", () => {
    const maxDays = 30;
    const perAction = (d: number) => d <= maxDays;
    expect(perAction(20) && perAction(20)).toBe(true);
  });

  it("고친 뒤: 20일 → 통과 · 다시 20일 → 409 extend_cap_exceeded(남은 10일) · 10일 → 통과 · 남은 0일", async () => {
    const db = feedDb();
    const { sb } = fakeDb(db);
    const first = await ext(sb, 20);
    expect(first).toMatchObject({ ok: true, daysAdded: 20 });
    const second = await ext(sb, 20);
    expect(second).toMatchObject({ ok: false, error: "extend_cap_exceeded", httpStatus: 409, leftDays: 10, maxDays: 30 });
    const third = await ext(sb, 10);
    expect(third).toMatchObject({ ok: true, leftDays: 0 });
    const end = Date.parse(String(db.feed_ad_campaigns[0].end_at));
    const start = Date.parse(String(db.feed_ad_campaigns[0].start_at));
    expect(Math.round((end - start) / DAY)).toBe(7 + 30);
    expect((await ext(sb, 1)).ok).toBe(false);
  });

  it("회원 유료 갱신 일수·일시중지 시간만큼 처음 종료일이 뒤로 간다 (상위노출과 같은 규칙)", async () => {
    const db = feedDb();
    const start = Date.parse(String(db.feed_ad_campaigns[0].start_at));
    db.feed_ad_campaigns[0].end_at = new Date(start + (7 + 14) * DAY + 2 * DAY).toISOString();
    db.feed_ad_campaigns[0].paused_seconds_total = 2 * 86_400;
    db.feed_ad_request_renewals = [{ campaign_id: "c1", days: 14 }];
    const { readFeedAdFreeExtendCap } = await import("@/lib/admin/ads-console/extend-limits");
    const cap = await readFeedAdFreeExtendCap(fakeDb(db).sb, "c1");
    expect(cap).toMatchObject({ maxDays: 30, leftDays: 30 });
    expect(Date.parse(cap!.originalEndAt)).toBe(start + 23 * DAY);
  });

  it("미리보기(광고 상세 입력 최대) = 처리 함수와 같은 남은 날", async () => {
    const db = feedDb();
    const { sb } = fakeDb(db);
    await ext(sb, 25);
    const { loadAdsConsoleExtendLimit } = await import("@/lib/admin/ads-console/server/extend-limit-server");
    const lim = await loadAdsConsoleExtendLimit(sb, { kind: "feed_member", id: "r1", linkedRequestId: "r1", linkedCampaignId: "c1" });
    expect(lim).toEqual({ maxDays: 5, capEndAt: null });
    const noCamp = await loadAdsConsoleExtendLimit(sb, { kind: "feed_member", id: "r9", linkedRequestId: "r9", linkedCampaignId: null });
    expect(noCamp).toEqual({ maxDays: null, capEndAt: null });
  });

  it("읽은 뒤 종료일이 바뀌면(다른 연장·갱신이 먼저) 덮어쓰지 않고 409 stale_state · 운영 배너는 수정에서", async () => {
    const db = feedDb();
    const base = fakeDb(db);
    const sb = {
      ...(base.sb as object),
      from: (t: string) => {
        const chain = (base.sb as unknown as { from: (t: string) => Record<string, unknown> }).from(t);
        if (t === "feed_ad_campaigns") {
          const upd = chain.update as (p: Row) => unknown;
          chain.update = (p: Row) => {
            db.feed_ad_campaigns[0].end_at = new Date(Date.now() + 40 * DAY).toISOString(); // 그 사이 바뀜
            return upd(p);
          };
        }
        return chain;
      },
    };
    const before = db.feed_ad_campaigns[0].end_at;
    const r = await ext(sb as never, 3);
    expect(r).toMatchObject({ ok: false, error: "stale_state", httpStatus: 409 });
    expect(db.feed_ad_campaigns[0].end_at).not.toBe(before);
    const op = feedDb({ request_id: null });
    expect(await ext(fakeDb(op).sb, 3)).toMatchObject({ ok: false, error: "operator_use_edit" });
  });

  it("상세 화면 실패 문구: extend_cap_exceeded · operator_use_edit → 이유 한 줄", async () => {
    const { adsConsoleActionFailureOf } = await import("@/lib/admin/ads-console/display");
    expect(adsConsoleActionFailureOf(409, { ok: false, error: "extend_cap_exceeded" })).toEqual({
      code: "extend_cap_exceeded",
      reasonKey: "ads_v4_a_reason_extend_cap_full",
      reload: true,
    });
    expect(adsConsoleActionFailureOf(409, { ok: false, error: "operator_use_edit" }).reasonKey).toBe("ads_v4_a_reason_extend_operator");
  });
});

/* ───────────────────────── 4) 삭제 → 삭제됨 → 되살리기 / 영구 삭제 ───────────────────────── */

describe("4) 홈 배너 — 삭제 표시 · 앱에서 빠짐 · 최대 10개 밖", () => {
  const banner = async (id: string, over: Row = {}) => {
    const { DEFAULT_HOME_LAYOUT } = await import("@/lib/home/home-layout-contract");
    return { ...DEFAULT_HOME_LAYOUT.banners[0], id, visible: true, startsAt: "", endsAt: "", ...over };
  };

  it("[고치기 전 재현] 삭제 표시만 붙은 배너를 예전 고객 판정(보이기·대상·기간)은 그대로 보인다", async () => {
    const { isHomeBannerInPeriod } = await import("@/lib/home/home-layout-contract");
    const b = await banner("h1", { deletedAt: "2026-12-01T00:00:00.000Z" });
    const oldFilter = (x: typeof b) => x.visible && x.audience === "all" && isHomeBannerInPeriod(x, Date.now());
    expect(oldFilter(b)).toBe(true);
  });

  it("고친 뒤: 고객 배너 판정·고객 구성에서 빠지고, 저장값을 거쳐도 표시가 남는다", async () => {
    const { normalizeHomeLayout, resolveAudienceBanners, DEFAULT_HOME_LAYOUT } = await import("@/lib/home/home-layout-contract");
    const { customerHomeLayout } = await import("@/lib/home/load-home-layout-server");
    const cfg = normalizeHomeLayout({
      ...DEFAULT_HOME_LAYOUT,
      banners: [await banner("h1", { deletedAt: "2026-12-01T00:00:00Z" }), await banner("h2")],
    });
    expect(cfg.banners.map((b) => [b.id, b.deletedAt ?? null])).toEqual([
      ["h2", null],
      ["h1", "2026-12-01T00:00:00.000Z"],
    ]);
    expect(resolveAudienceBanners(cfg, false).map((b) => b.id)).toEqual(["h2"]);
    expect(customerHomeLayout(cfg).banners.map((b) => b.id)).toEqual(["h2"]);
  });

  it("최대 10개는 삭제 표시 안 된 배너만 센다 (저장 검사 · 정리 둘 다)", async () => {
    const { validateHomeLayoutPayload, normalizeHomeLayout, DEFAULT_HOME_LAYOUT, HOME_LAYOUT_SCHEMA_VERSION } = await import(
      "@/lib/home/home-layout-contract"
    );
    const live = await Promise.all(Array.from({ length: 10 }, (_, i) => banner(`l${i}`)));
    const del = await Promise.all(Array.from({ length: 3 }, (_, i) => banner(`d${i}`, { deletedAt: "2026-12-01T00:00:00Z", visible: false })));
    const body = { ...DEFAULT_HOME_LAYOUT, schemaVersion: HOME_LAYOUT_SCHEMA_VERSION, banners: [...del, ...live] };
    expect(validateHomeLayoutPayload(body).ok).toBe(true);
    expect(normalizeHomeLayout(body).banners.filter((b) => !b.deletedAt)).toHaveLength(10);
    expect(validateHomeLayoutPayload({ ...body, banners: [...live, await banner("l10")] })).toEqual({ ok: false, error: "too_many_banners" });
  });

  it("계획: 노출 중 삭제 = 종료 + 숨김 + 삭제 표시 · 되살리기 = 표시만 지움(10개 차면 거절) · 영구 삭제 = 삭제 표시만", async () => {
    const { DEFAULT_HOME_LAYOUT } = await import("@/lib/home/home-layout-contract");
    const { planHomeBannerSoftDelete, planHomeBannerRestore, planHomeBannerPurge } = await import(
      "@/lib/admin/ads-console/home-banner-delete-plan"
    );
    const now = "2026-12-01T05:00:00.000Z";
    const cfg = { ...DEFAULT_HOME_LAYOUT, banners: [await banner("h1"), await banner("h2")] };
    const del = planHomeBannerSoftDelete(cfg, "h1", now);
    expect(del.ok).toBe(true);
    if (!del.ok) return;
    expect(del.endsFirst).toBe(true);
    expect(del.after).toMatchObject({ id: "h1", visible: false, deletedAt: now, endsAt: now });
    expect(planHomeBannerSoftDelete(del.config, "h1", now)).toEqual({ ok: false, error: "already_deleted" });
    expect(planHomeBannerPurge(cfg, "h1")).toEqual({ ok: false, error: "not_deleted" });
    const restored = planHomeBannerRestore(del.config, "h1");
    expect(restored.ok && restored.after && "deletedAt" in restored.after).toBe(false);
    const full = { ...del.config, banners: [...del.config.banners, ...(await Promise.all(Array.from({ length: 9 }, (_, i) => banner(`x${i}`))))] };
    expect(planHomeBannerRestore(full, "h1")).toEqual({ ok: false, error: "restore_limit" });
    const purged = planHomeBannerPurge(del.config, "h1");
    expect(purged.ok && purged.config.banners.map((b) => b.id)).toEqual(["h2"]);
  });

  it("삭제됨이 20개로 가득이면 21번째 삭제는 저장 전에 deleted_limit 로 이유를 알린다 (최종 재감사 3)", async () => {
    const { DEFAULT_HOME_LAYOUT } = await import("@/lib/home/home-layout-contract");
    const { planHomeBannerSoftDelete } = await import("@/lib/admin/ads-console/home-banner-delete-plan");
    const { adminAdDeleteErrorMessageKey } = await import("@/lib/admin/ads-delete/admin-ad-delete-contract");
    const deleted = await Promise.all(
      Array.from({ length: 20 }, (_, i) => banner(`d${i}`, { deletedAt: "2026-11-30T00:00:00Z", visible: false }))
    );
    const cfg = { ...DEFAULT_HOME_LAYOUT, banners: [await banner("h1"), ...deleted] };
    expect(planHomeBannerSoftDelete(cfg, "h1", "2026-12-01T05:00:00.000Z")).toEqual({ ok: false, error: "deleted_limit" });
    expect(adminAdDeleteErrorMessageKey("deleted_limit")).toBe("ads_v4_a_err_deleted_limit");
  });

  it("목록 행: 삭제 표시 = 「삭제됨」 · 자리 번호는 앱에 나오는 배너 안에서만", async () => {
    const { adsConsoleRowsFromHomeBanners, filterAdsConsoleRows } = await import("@/lib/admin/ads-console/list-model");
    const rows = adsConsoleRowsFromHomeBanners([
      await banner("h1", { deletedAt: "2026-12-01T00:00:00Z", visible: false }),
      await banner("h2"),
      await banner("h3"),
    ]);
    expect(rows.map((r) => [r.id, r.status, r.locationTarget])).toEqual([
      ["h1", "deleted", null],
      ["h2", "live", "1"],
      ["h3", "live", "2"],
    ]);
    expect(filterAdsConsoleRows(rows, {}).map((r) => r.id)).toEqual(["h2", "h3"]);
    expect(filterAdsConsoleRows(rows, { status: "deleted" }).map((r) => r.id)).toEqual(["h1"]);
  });
});

describe("4) 판정 표 · 삭제 흐름 — 삭제됨 = 되살리기 + 영구 삭제", () => {
  it("홈 배너·인트로 소재 삭제됨 → [되살리기, 영구 삭제] · 영구 삭제 처리 함수 없는 종류는 되살리기만", async () => {
    const { resolveAdsConsoleButtons } = await import("@/lib/admin/ads-console/action-matrix");
    const hb = resolveAdsConsoleButtons({ kind: "home_banner", status: "deleted", advertiserClass: "operator", deleteKind: "home_banner", id: "h1" });
    expect(hb.map((b) => [b.action, b.enabled, b.labelKey, b.tone])).toEqual([
      ["undelete", true, null, "primary"],
      ["delete", true, "ads_v4_a_action_purge", "danger"],
    ]);
    const intro = resolveAdsConsoleButtons({ kind: "intro", status: "deleted", advertiserClass: "operator", deleteKind: "intro_creative", id: "i1" });
    expect(intro.map((b) => b.action)).toEqual(["undelete", "delete"]);
    const feed = resolveAdsConsoleButtons({ kind: "feed_member", status: "deleted", advertiserClass: "member", deleteKind: "feed_request", id: "f1" });
    expect(feed.map((b) => b.action)).toEqual(["undelete"]);
    const { adsConsoleBulkEligible } = await import("@/lib/admin/ads-console/bulk-actions");
    expect(
      adsConsoleBulkEligible(
        { kind: "home_banner", id: "h1", status: "deleted", advertiserClass: "operator", payStatus: "none", deleteKind: "home_banner", pausedBy: null },
        "delete"
      )
    ).toBe(false);
  });

  it("요청 본문: 삭제됨 행에서만 purge 표시 · 확인 글자 = 영구 삭제 · 노출 중 삭제 표시 = 종료하고 삭제", async () => {
    const { adsConsoleDeleteBody, adsConsoleDeleteConfirmKey, adsConsoleDeletePlanOf, adsConsoleDeleteSummaryLines } = await import(
      "@/lib/admin/ads-console/delete-flow"
    );
    expect(adsConsoleDeleteBody({ kind: "home_banner", id: "h1", status: "deleted" }, { preview: true, fault: null, lang: "ko" }).payload).toEqual({
      lang: "ko",
      preview: true,
      purge: true,
    });
    expect(adsConsoleDeleteBody({ kind: "home_banner", id: "h1", status: "live" }, { preview: true, fault: null, lang: "ko" }).payload).toEqual({
      lang: "ko",
      preview: true,
    });
    const purge = adsConsoleDeletePlanOf({ ok: true, preview: true, plan: { mode: "hard", purge: true } })!;
    expect(adsConsoleDeleteConfirmKey(purge)).toBe("ads_v4_a_action_purge");
    const t = (key: string) => key;
    expect(adsConsoleDeleteSummaryLines(purge, null, "free", t as never, "ko")).toEqual([
      "ads_console_delete_mode_line",
      "ads_v4_a_delete_purge_desc",
    ]);
    const soft = adsConsoleDeletePlanOf({ ok: true, preview: true, plan: { mode: "soft", endsFirst: true } })!;
    expect(adsConsoleDeleteConfirmKey(soft)).toBe("ads_v4_a_action_end_and_delete");
    expect(adsConsoleDeleteSummaryLines(soft, null, "free", t as never, "ko")).toContain("ads_v4_a_delete_soft_live_line");
  });
});

describe("4) 처리부 — 홈 배너 (홈 구성 저장 · 판 번호)", () => {
  const put = vi.fn();
  let store: { source: "db"; config: unknown; revision: string };
  let readRevision: string | null = null;
  beforeEach(async () => {
    vi.resetModules();
    put.mockReset();
    readRevision = null;
    const { DEFAULT_HOME_LAYOUT, normalizeHomeLayout } = await import("@/lib/home/home-layout-contract");
    store = {
      source: "db",
      revision: "rev-1",
      config: normalizeHomeLayout({
        ...DEFAULT_HOME_LAYOUT,
        banners: DEFAULT_HOME_LAYOUT.banners.map((b) => ({ ...b, visible: true, startsAt: "", endsAt: "" })),
      }),
    };
    vi.doMock("@/lib/home/load-home-layout-server", () => ({
      loadHomeLayoutFromStore: async () => ({ ...store, revision: readRevision ?? store.revision }),
    }));
    vi.doMock("@/app/api/admin/home-layout/route", () => ({
      PUT: async (r: Request) => {
        put(r);
        const body = JSON.parse(await r.text()) as { config: unknown; expectedRevision: string };
        if (body.expectedRevision !== store.revision) return new Response("{}", { status: 409 });
        const { normalizeHomeLayout } = await import("@/lib/home/home-layout-contract");
        store = { source: "db", revision: `${store.revision}+`, config: normalizeHomeLayout(body.config) };
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    }));
  });

  const run = async (over: Row) => {
    const { handleAdsConsoleExtraDelete } = await import("@/lib/admin/ads-console/server/extra-delete");
    const id = (store.config as { banners: { id: string }[] }).banners[0].id;
    return handleAdsConsoleExtraDelete(new NextRequest("http://x/api/admin/ads-console/action", { method: "POST" }), {
      sb: {} as never,
      adminUserId: "admin-1",
      kind: "home_banner",
      id: String(over.id ?? id),
      reason: "운영 정리",
      preview: false,
      undelete: false,
      ...over,
    } as never);
  };

  it("[고치기 전 동작 대비] 삭제해도 배열에 남는다(삭제 표시) → 되살리기 → 다시 삭제 → 영구 삭제(purge 표시만)", async () => {
    const id = (store.config as { banners: { id: string }[] }).banners[0].id;
    const prev = await run({ preview: true });
    expect(await prev.json()).toMatchObject({ ok: true, preview: true, plan: { mode: "soft", endsFirst: true } });
    expect(put).not.toHaveBeenCalled();

    const del = await run({});
    expect(del.status).toBe(200);
    const after = (store.config as { banners: { id: string; deletedAt?: string; visible: boolean }[] }).banners;
    const hit = after.find((b) => b.id === id)!;
    expect(hit.deletedAt).toBeTruthy();
    expect(hit.visible).toBe(false);
    expect(after[after.length - 1].id).toBe(id);
    expect(auditCalls.at(-1)).toMatchObject({ targetType: "ad:home_banner", action: "ad.delete", after: { mode: "soft" } });

    // 표시 없이 한 번 더 누른 삭제(두 번 누름) → 이미 삭제됨 · 지우지 않는다
    const again = await run({ id });
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe("already_deleted");

    const un = await run({ id, undelete: true });
    expect(un.status).toBe(200);
    expect((store.config as { banners: { id: string; deletedAt?: string }[] }).banners.find((b) => b.id === id)!.deletedAt).toBeUndefined();

    expect((await run({ id, purge: true })).status).toBe(409); // 삭제 표시가 아니면 영구 삭제 안 함
    await run({ id });
    const pv = await run({ id, purge: true, preview: true });
    expect(await pv.json()).toMatchObject({ ok: true, plan: { mode: "hard", purge: true } });
    const purged = await run({ id, purge: true });
    expect(purged.status).toBe(200);
    expect((store.config as { banners: { id: string }[] }).banners.some((b) => b.id === id)).toBe(false);
    expect(auditCalls.at(-1)).toMatchObject({ action: "ad.delete", after: { mode: "purge" }, before: { banner: { id } } });
  });

  it("다른 저장이 먼저 들어가면(판 번호) 409 stale_state · 덮어쓰지 않음", async () => {
    const snapshot = store;
    readRevision = "old"; // 화면·처리부가 읽은 판이 이미 지난 판
    const res = await run({});
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("stale_state");
    expect(store).toBe(snapshot);
  });
});

describe("4) 인트로 소재 — 삭제 표시 · 모든 고객 읽기에서 빠짐", () => {
  const creative = (id: string, over: Row = {}): Row => ({
    id,
    name: id,
    status: "active",
    sort_order: 10,
    start_at: null,
    end_at: null,
    image_path: `${id}.png`,
    image_sha256: "a".repeat(64),
    image_mime: "image/png",
    image_bytes: 1,
    image_width: 1080,
    image_height: 1920,
    background_color: "#075740",
    duration_ms: 2000,
    cta_href: null,
    show_ad_label: true,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    deleted_at: null,
    ...over,
  });

  beforeEach(async () => {
    vi.resetModules();
  });

  it("[고치기 전 재현] 예전 고객 판정(상태 active 만)은 삭제 표시가 붙은 행을 그대로 내보낸다", () => {
    const rows = [creative("i1", { deleted_at: "2026-12-01T00:00:00Z" })];
    expect(rows.filter((r) => r.status === "active")).toHaveLength(1);
  });

  it("고친 뒤: 삭제 표시 행은 늘 ended(DB 검사) → 발견 응답(기기 묶음)에 없음 · 순수 판정·어드민 소재 목록도 뺀다", async () => {
    // DB 검사 `deleted_at IS NULL OR status <> 'active'` — 삭제 표시된 행은 active 일 수 없다(삭제 함수도 ended 로 함께 바꾼다)
    const db: Db = {
      launch_intro_creatives: [creative("i1"), creative("i2", { status: "ended", deleted_at: "2026-12-01T00:00:00Z" })],
      admin_settings: [],
    };
    const { sb } = fakeDb(db);
    const pool = await import("@/lib/launch-intro/pool-server");
    pool.__resetLaunchIntroPoolServerForTests();
    const live = await pool.listLiveLaunchIntroPoolRows(sb);
    expect(live.ok && live.rows.map((r) => r.id)).toEqual(["i1"]);
    const admin = await pool.listLaunchIntroPoolRows(sb);
    expect(admin.ok && admin.rows.map((r) => r.id)).toEqual(["i1"]);
    // 순수 판정은 상태와 상관없이 삭제 표시를 뺀다(검사 앞 단계 방어)
    const { selectLiveLaunchIntroPoolRows } = await import("@/lib/launch-intro/pool");
    const forced = [creative("i1"), creative("i3", { deleted_at: "2026-12-01T00:00:00Z" })];
    expect(selectLiveLaunchIntroPoolRows(forced as never).map((r: { id: string }) => r.id)).toEqual(["i1"]);
  });

  it("열이 없는 DB(마이그레이션 전)에서도 읽기가 그대로다 — 앱 인트로가 멈추지 않는다", async () => {
    const db: Db = { launch_intro_creatives: [creative("i1", { deleted_at: undefined })] };
    const { sb } = fakeDb(db, { missingColumns: { launch_intro_creatives: ["deleted_at"] } });
    const pool = await import("@/lib/launch-intro/pool-server");
    pool.__resetLaunchIntroPoolServerForTests();
    const live = await pool.listLiveLaunchIntroPoolRows(sb);
    expect(live.ok && live.rows.map((r) => r.id)).toEqual(["i1"]);
    const admin = await pool.listLaunchIntroPoolRows(sb);
    expect(admin.ok && admin.rows.map((r) => r.id)).toEqual(["i1"]);
  });

  it("처리부: 켜진 소재 삭제 = 종료 + 삭제 표시(읽은 판) → 되살리기(종료 그대로) → 삭제 → 영구 삭제(삭제 표시 행만)", async () => {
    const db: Db = { launch_intro_creatives: [creative("i1")], launch_intro_publications: [] };
    const { sb } = fakeDb(db);
    const { handleAdsConsoleExtraDelete } = await import("@/lib/admin/ads-console/server/extra-delete");
    const base = { sb, adminUserId: "admin-1", kind: "intro_creative" as const, id: "i1", reason: "운영 정리", preview: false, undelete: false };
    const req = () => new NextRequest("http://x/a", { method: "POST" });

    const pv = await handleAdsConsoleExtraDelete(req(), { ...base, preview: true });
    expect(await pv.json()).toMatchObject({ plan: { mode: "soft", endsFirst: true } });

    expect((await handleAdsConsoleExtraDelete(req(), base)).status).toBe(200);
    expect(db.launch_intro_creatives[0]).toMatchObject({ status: "ended" });
    expect(db.launch_intro_creatives[0].deleted_at).toBeTruthy();
    expect((await handleAdsConsoleExtraDelete(req(), base)).status).toBe(409); // 두 번 누름

    expect((await handleAdsConsoleExtraDelete(req(), { ...base, undelete: true })).status).toBe(200);
    expect(db.launch_intro_creatives[0]).toMatchObject({ status: "ended", deleted_at: null });
    expect((await handleAdsConsoleExtraDelete(req(), { ...base, purge: true })).status).toBe(409);

    expect((await handleAdsConsoleExtraDelete(req(), base)).status).toBe(200);
    expect((await handleAdsConsoleExtraDelete(req(), { ...base, purge: true })).status).toBe(200);
    expect(db.launch_intro_creatives).toHaveLength(0);
    expect(auditCalls.at(-1)).toMatchObject({ targetType: "ad:intro_creative", after: { mode: "purge" }, before: { id: "i1" } });
  });

  it("읽은 판과 다르면(그 사이 저장) 삭제 표시하지 않고 409 stale_state", async () => {
    const db: Db = { launch_intro_creatives: [creative("i1")] };
    const base = fakeDb(db);
    let n = 0;
    const sb = {
      ...(base.sb as object),
      from: (t: string) => {
        const c = (base.sb as unknown as { from: (t: string) => Record<string, unknown> }).from(t);
        const upd = c.update as (p: Row) => unknown;
        c.update = (p: Row) => {
          if (n++ === 0) db.launch_intro_creatives[0].updated_at = "2026-12-01T09:00:00Z";
          return upd(p);
        };
        return c;
      },
    };
    const { handleAdsConsoleExtraDelete } = await import("@/lib/admin/ads-console/server/extra-delete");
    const res = await handleAdsConsoleExtraDelete(new NextRequest("http://x/a", { method: "POST" }), {
      sb: sb as never,
      adminUserId: "admin-1",
      kind: "intro_creative",
      id: "i1",
      reason: "운영 정리",
      preview: false,
      undelete: false,
    });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("stale_state");
    expect(db.launch_intro_creatives[0]).toMatchObject({ status: "active", deleted_at: null });
  });

  it("마이그레이션(구조 확인): 삭제 표시 열 + 삭제된 소재는 active 불가 검사 + 원장 deleted", () => {
    const sql = read(MIGRATION);
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS deleted_at timestamptz NULL;");
    expect(sql).toContain("CHECK (deleted_at IS NULL OR status <> 'active')");
    expect((sql.match(/\(c\.deleted_at IS NOT NULL\) AS is_deleted,\n/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect((sql.match(/NULL::text, ip\.is_deleted, NULL::uuid, NULL::uuid/g) ?? []).length).toBe(2);
  });
});
