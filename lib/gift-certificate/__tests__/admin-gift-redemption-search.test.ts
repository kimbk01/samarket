/**
 * 재감사 2026-12-02 결함 재현: 흔한 검색어(맞는 상품권 3,000개)에서 id 를 한 질의에 다 넣으면 주소가 너무 길어 실패했다.
 * → 200개 이하 묶음으로 나눠 읽고, 합쳐서 중복 제거·최신순 정렬하는지 확인 (모의 supabase).
 */
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ADMIN_GIFT_REDEMPTION_SEARCH_BATCH,
  collectAdminGiftRedemptionsForSearch,
  resolveAdminGiftRedemptionSearch,
} from "@/lib/gift-certificate/admin-gift-redemption-search";

type Call = { table: string; filters: [string, string, unknown][]; range: [number, number] | null };

const INSTANCE_IDS = Array.from({ length: 3000 }, (_, i) => `inst-${String(i).padStart(4, "0")}`);
/** 매장 검색도 맞음 — 매장 s1 의 사용 기록은 상품권 검색 결과와 일부 겹친다(중복 제거 확인) */
const STORE_IDS = ["s1"];

function redemptionFor(instanceId: string) {
  const n = Number(instanceId.slice(5));
  return {
    id: `red-${instanceId.slice(5)}`,
    created_at: new Date(Date.UTC(2026, 0, 1) + n * 60000).toISOString(),
    instance_id: instanceId,
    store_id: n < 10 ? "s1" : "s2",
    reversed: n % 2 === 1,
  };
}
const ALL_REDEMPTIONS = INSTANCE_IDS.map(redemptionFor);

function makeSb(calls: Call[]): SupabaseClient {
  return {
    from(table: string) {
      const call: Call = { table, filters: [], range: null };
      calls.push(call);
      const resolve = () => {
        let rows: Record<string, unknown>[] = [];
        if (table === "gift_certificate_instances" && call.filters.some((f) => f[0] === "ilike")) {
          rows = INSTANCE_IDS.map((id) => ({ id }));
        } else if (table === "stores" && call.filters.some((f) => f[0] === "ilike")) {
          rows = STORE_IDS.map((id) => ({ id }));
        } else if (table === "gift_certificate_redemptions") {
          rows = ALL_REDEMPTIONS.filter((r) =>
            call.filters.every(([op, col, val]) => {
              if (op === "in") return (val as string[]).includes(String(r[col as keyof typeof r]));
              if (op === "eq") return r[col as keyof typeof r] === val;
              return true;
            })
          );
        }
        const [from, to] = call.range ?? [0, rows.length - 1];
        return { data: rows.slice(from, to + 1), error: null };
      };
      const chain: Record<string, unknown> = {
        select: () => chain,
        order: () => chain,
        ilike: (col: string, v: string) => (call.filters.push(["ilike", col, v]), chain),
        in: (col: string, v: string[]) => {
          // 묶음 상한 — 한 질의 id 수가 200 을 넘으면 실패(주소 길이 초과 재현)
          if (v.length > ADMIN_GIFT_REDEMPTION_SEARCH_BATCH) throw new Error("URI too long");
          call.filters.push(["in", col, v]);
          return chain;
        },
        eq: (col: string, v: unknown) => (call.filters.push(["eq", col, v]), chain),
        range: (from: number, to: number) => {
          call.range = [from, to];
          return chain;
        },
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(resolve()).then(res, rej),
      };
      return chain;
    },
  } as unknown as SupabaseClient;
}

describe("상품권 사용 내역 검색 — 흔한 검색어(id 3,000개)", () => {
  it("맞는 id 를 모으고, 사용 기록은 200개 묶음으로 나눠 읽어 중복 없이 최신순으로 합친다", async () => {
    const calls: Call[] = [];
    const sb = makeSb(calls);
    const match = await resolveAdminGiftRedemptionSearch(sb, "a");
    expect(match?.instanceIds).toHaveLength(3000);
    expect(match?.storeIds).toEqual(["s1"]);

    calls.length = 0;
    const found = await collectAdminGiftRedemptionsForSearch(sb, match!);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    const byInstance = calls.filter(
      (c) => c.table === "gift_certificate_redemptions" && c.filters.some((f) => f[0] === "in" && f[1] === "instance_id")
    );
    // 3,000 / 200 = 15 묶음 (각 묶음 결과 200행 < 1,000 이라 묶음당 1번)
    expect(byInstance).toHaveLength(15);
    for (const c of byInstance) {
      expect((c.filters.find((f) => f[0] === "in")![2] as string[]).length).toBeLessThanOrEqual(200);
    }
    // 매장 s1 결과(10건)는 상품권 결과와 겹침 → 중복 제거 후 3,000건
    expect(found.rows).toHaveLength(3000);
    expect(new Set(found.rows.map((r) => r.id)).size).toBe(3000);
    // 최신순
    expect(found.rows[0].id).toBe("red-2999");
    expect(found.rows[2999].id).toBe("red-0000");
  });

  it("취소 반영 거름(reversed)도 묶음별로 걸어 정확히 거른다", async () => {
    const sb = makeSb([]);
    const match = await resolveAdminGiftRedemptionSearch(sb, "a");
    const notReversed = await collectAdminGiftRedemptionsForSearch(sb, match!, { reversed: false });
    const reversed = await collectAdminGiftRedemptionsForSearch(sb, match!, { reversed: true });
    expect(notReversed.ok && notReversed.rows.length).toBe(1500);
    expect(reversed.ok && reversed.rows.length).toBe(1500);
    if (reversed.ok) expect(reversed.rows.every((r) => Number(r.id.slice(4)) % 2 === 1)).toBe(true);
  });
});

describe("사용 내역 거름 바꾸면 1쪽 (재감사 2026-12-02)", () => {
  it("다른 거름에서 고른 쪽 번호는 쓰지 않는다", async () => {
    const { resolveAdminGiftScopedPage } = await import("@/lib/gift-certificate/admin-gift-list-page");
    expect(resolveAdminGiftScopedPage({ scope: "all", page: 5 }, "all")).toBe(5);
    expect(resolveAdminGiftScopedPage({ scope: "all", page: 5 }, "reversed")).toBe(1);
  });

  it("사용 내역 화면이 거름별 쪽 번호를 쓴다 (구조 확인)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("components/admin/gift/panels/AdminGiftRedemptionsPanel.tsx", "utf8");
    expect(src).toContain("resolveAdminGiftScopedPage(pageState, activeFilter)");
    expect(src).not.toMatch(/const \[page, setPage\] = useState\(1\)/);
  });
});
