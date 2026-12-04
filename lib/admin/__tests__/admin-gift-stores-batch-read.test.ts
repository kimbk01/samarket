/**
 * 재감사 v2 §5-6 잔여 — GET /api/admin/gift-certificates/stores 매장 목록이 매장마다 금액 질의 약 10번을 **차례로** 돌던 것
 * (쪽 20곳이면 약 200번)을 매장 묶음 조회(배열 `in` · 배열 함수) 1벌로 바꾼다.
 * 응답은 예전과 같아야 한다 — 스냅숏은 고치기 전 라우트로 만든 값(`fixtures/admin-gift-stores-snapshot.json`).
 */
import "@/lib/i18n/admin-catalog";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { makeMemorySupabase, type MemRow } from "./helpers/postgrest-memory-fake";

const S1 = "00000000-0000-4000-8000-0000000000a1";
const S2 = "00000000-0000-4000-8000-0000000000a2";
const S3 = "00000000-0000-4000-8000-0000000000a3";
const AVAIL: Record<string, number> = { [S1]: 1500, [S2]: 0, [S3]: 320 };

function tables(): Record<string, MemRow[]> {
  return {
    stores: [
      { id: S1, store_name: "Alpha", owner_user_id: "o1" },
      { id: S2, store_name: "Bravo", owner_user_id: "o2" },
      { id: S3, store_name: "Charlie", owner_user_id: "o3" },
    ],
    gift_certificate_products: [
      { id: "p1", store_id: S1, active: true },
      { id: "p2", store_id: S1, active: false },
      { id: "p3", store_id: S2, active: true },
      { id: "p4", store_id: S3, active: true },
      { id: "p5", store_id: S3, active: true },
    ],
    store_cash_accounts: [
      { store_id: S1, balance: 700 },
      { store_id: S3, balance: 50 },
    ],
    store_cash_recovery_obligations: [
      { id: "r1", store_id: S1, amount_remaining: 100, status: "OPEN" },
      { id: "r2", store_id: S1, amount_remaining: 40, status: "CLEARED" },
      { id: "r3", store_id: S3, amount_remaining: 25, status: "PARTIALLY_CLEARED" },
    ],
    gift_certificate_cash_out_requests: [
      { id: "c1", store_id: S1, amount: 200, status: "REQUESTED" },
      { id: "c2", store_id: S1, amount: 300, status: "APPROVED" },
      { id: "c3", store_id: S3, amount: 90, status: "PAID" },
    ],
    gift_certificate_conversion_requests: [
      { id: "v1", store_id: S1, amount: 60, status: "REQUESTED" },
      { id: "v2", store_id: S2, amount: 80, status: "COMPLETED" },
    ],
    gift_certificate_redemptions: [
      { id: "d1", store_id: S1, redeemed_amount: 1000, platform_fee_amount: 50, merchant_net_amount: 950, reversed: false },
      { id: "d2", store_id: S1, redeemed_amount: 400, platform_fee_amount: 20, merchant_net_amount: 380, reversed: false },
      { id: "d3", store_id: S3, redeemed_amount: 300, platform_fee_amount: 15, merchant_net_amount: 285, reversed: true },
    ],
    gift_certificate_revenue_ledger: [
      { id: "l1", store_id: S1, redemption_id: "d1", entry_type: "REVENUE_AVAILABLE", amount: 950 },
      { id: "l2", store_id: S3, redemption_id: "d3", entry_type: "REVERSED", amount: -285 },
    ],
    gift_certificate_instances: [
      { id: "i1", store_id: S1, remaining_balance: 500, status: "ACTIVE" },
      { id: "i2", store_id: S1, remaining_balance: 0, status: "REDEEMED" },
      { id: "i3", store_id: S2, remaining_balance: 120, status: "GIFT_LOCKED" },
    ],
    gift_certificate_store_payouts: [
      { id: "y1", store_id: S1, amount: 400, created_at: "2026-11-01T00:00:00Z" },
      { id: "y2", store_id: S1, amount: 100, created_at: "2026-11-02T00:00:00Z" },
    ],
  };
}

let mem: ReturnType<typeof makeMemorySupabase>;
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "u" }, sb: mem.sb }),
}));
vi.mock("@/lib/gift-certificate/admin-gift-ops-profile", () => ({
  loadAdminGiftProfileMap: async () => new Map(),
  adminGiftProfileLabel: () => "",
}));

function payoutSummary(storeId: string, rows: MemRow[]) {
  const mine = rows.filter((r) => r.store_id === storeId);
  return {
    store_id: storeId,
    available: AVAIL[storeId] ?? 0,
    paid_out: mine.reduce((s, r) => s + Number(r.amount), 0),
    payout_count: mine.length,
    last_paid_at: mine.length ? mine.map((r) => String(r.created_at)).sort().at(-1) : null,
  };
}

async function run(query: string, opts: { manyMissing?: boolean; only?: string[] } = {}) {
  const t = tables();
  if (opts.only) t.gift_certificate_products = t.gift_certificate_products.filter((p) => opts.only!.includes(String(p.store_id)));
  mem = makeMemorySupabase({
    tables: t,
    rpc: {
      gift_certificate_store_revenue_available: (a) => ({ data: AVAIL[String(a.p_store_id)] ?? 0, error: null }),
      gift_certificate_store_payout_summary: (a) => ({
        data: payoutSummary(String(a.p_store_id), t.gift_certificate_store_payouts),
        error: null,
      }),
      ...(opts.manyMissing
        ? {
            gift_certificate_store_revenue_available_many: () => ({
              data: null,
              error: {
                code: "PGRST202",
                message: "Could not find the function public.gift_certificate_store_revenue_available_many",
              } as { message: string },
            }),
          }
        : {
            gift_certificate_store_revenue_available_many: (a) => ({
              data: (a.p_store_ids as string[]).map((sid) => ({ store_id: sid, available: AVAIL[sid] ?? 0 })),
              error: null,
            }),
          }),
    },
  });
  const { GET } = await import("@/app/api/admin/gift-certificates/stores/route");
  const { NextRequest } = await import("next/server");
  const res = await GET(new NextRequest(`http://x/api/admin/gift-certificates/stores${query}`));
  return { status: res.status, body: await res.json(), calls: mem.calls };
}

const SNAPSHOT = path.join(__dirname, "fixtures/admin-gift-stores-snapshot.json");

describe("GET gift-certificates/stores — 매장 묶음 조회 (§5-6 잔여)", () => {
  it("응답이 고치기 전과 같다 (목록·매장 상세)", async () => {
    const both = { list: (await run("")).body, detail: (await run(`?storeId=${S1}`)).body };
    if (process.env.WRITE_ADMIN_GIFT_STORES_SNAPSHOT === "1" || !existsSync(SNAPSHOT)) {
      writeFileSync(SNAPSHOT, `${JSON.stringify(both, null, 2)}\n`);
    }
    expect(both).toEqual(JSON.parse(readFileSync(SNAPSHOT, "utf8")));
  });
  it("목록 DB 호출 수가 매장 수와 무관하다 (매장 1곳 = 3곳) · 매장 단건 함수 호출 0", async () => {
    const one = await run("", { only: [S1] });
    const three = await run("");
    expect(three.calls.length).toBe(one.calls.length);
    const perStore = three.calls.filter(
      (c) => c.name === "gift_certificate_store_revenue_available" || c.name === "gift_certificate_store_payout_summary"
    );
    expect(perStore).toHaveLength(0);
  });

  it("재발 방지: 매장 목록 처리기는 매장 금액을 묶음 함수로만 읽는다 (처리기 안 RPC·반복 금액 읽기 없음)", () => {
    const src = readFileSync(path.join(process.cwd(), "app/api/admin/gift-certificates/stores/route.ts"), "utf8");
    expect(src).not.toMatch(/\.rpc\(/);
    expect(src).not.toMatch(/for \([^)]*\)\s*\{[^}]*await\s+load/);
    expect(src).toMatch(/loadAdminGiftStoreMoneyMap\(sb, storeIds\)/);
  });
});
