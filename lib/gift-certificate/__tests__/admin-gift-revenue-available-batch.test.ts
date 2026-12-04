/**
 * 재감사 v2 §5-6 — 상품권 전환·현금화 목록: 매장마다 `gift_certificate_store_revenue_available` RPC → 배열 RPC 1회.
 * 매장별 「쓸 수 있는 매출」 값은 예전과 같아야 한다(배열 함수는 단건 함수를 그대로 부른다 — 정의 1곳).
 */
import "@/lib/i18n/admin-catalog";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { makeMemorySupabase } from "@/lib/admin/__tests__/helpers/postgrest-memory-fake";

const AVAIL: Record<string, number> = { s1: 1200, s2: 0, s3: 75 };
let mem: ReturnType<typeof makeMemorySupabase>;

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, sb: mem.sb, userId: "a" }),
}));

function setup() {
  mem = makeMemorySupabase({
    tables: {
      gift_certificate_conversion_requests: ["s1", "s2", "s3", "s1"].map((s, i) => ({
        id: `c${i}`, store_id: s, owner_user_id: `u${i}`, amount: 10, status: "APPROVED", created_at: `2026-11-0${i + 1}T00:00:00Z`,
      })),
      gift_certificate_cash_out_requests: ["s3", "s2", "s1"].map((s, i) => ({
        id: `o${i}`, store_id: s, owner_user_id: `u${i}`, amount: 5, status: "PAID", created_at: `2026-11-0${i + 1}T00:00:00Z`,
      })),
      stores: [{ id: "s1", store_name: "A" }, { id: "s2", store_name: "B" }, { id: "s3", store_name: "C" }],
    },
    rpc: {
      gift_certificate_store_revenue_available: (a) => ({ data: AVAIL[String(a.p_store_id)] ?? 0, error: null }),
      gift_certificate_store_revenue_available_many: (a) => ({
        data: ((a.p_store_ids as string[]) ?? []).map((id) => ({ store_id: id, available: AVAIL[id] ?? 0 })),
        error: null,
      }),
    },
  });
}

describe("상품권 목록 쓸 수 있는 매출 — 배열 RPC 1회 (§5-6)", () => {
  for (const [label, modPath, key] of [
    ["전환", "@/app/api/admin/gift-certificates/conversions/route", "conversions"],
    ["현금화", "@/app/api/admin/gift-certificates/cash-outs/route", "cashOuts"],
  ] as const) {
    it(`${label}: 매장 3곳이어도 RPC 1회 · 값 그대로`, async () => {
      setup();
      vi.resetModules();
      const { GET } = await import(modPath);
      const res = await GET(new NextRequest("http://x/api"));
      const body = await res.json();
      const rows = body[key] as Array<{ storeId?: string; store_id?: string; availableRevenue: number }>;
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) expect(r.availableRevenue).toBe(AVAIL[String(r.storeId ?? r.store_id)]);
      expect(mem.calls.filter((c) => c.kind === "rpc")).toHaveLength(1);
    });
  }
});
