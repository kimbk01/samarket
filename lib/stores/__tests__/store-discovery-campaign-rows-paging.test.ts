/**
 * 매장 홈 공유 캐시 3단계 재감사(2026-12-06) — 끝나지 않은 캠페인 전체 읽기는 1000행 상한을 넘으면 나눠 읽고,
 * 실패하면 던진다(일부만 캐시하지 않음).
 */
import { describe, expect, it } from "vitest";
import { loadNotEndedStoreDiscoveryCampaignRows } from "@/lib/stores/load-store-discovery-campaigns-for-home";

const row = (i: number) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  store_id: "11111111-1111-4111-8111-111111111111",
  campaign_type: "event",
  title: `t${i}`,
  body_copy: null,
  start_at: "2026-12-01T00:00:00Z",
  end_at: "2027-01-01T00:00:00Z",
  is_active: true,
});

function fakeSb(total: number, failAt?: number) {
  const ranges: Array<[number, number]> = [];
  const sb = {
    from: () => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "gt", "order"]) q[m] = () => q;
      q.range = async (a: number, b: number) => {
        ranges.push([a, b]);
        if (failAt != null && a >= failAt) return { data: null, error: { message: "boom" } };
        const data = Array.from({ length: Math.max(0, Math.min(total, b + 1) - a) }, (_, k) => row(a + k));
        return { data, error: null };
      };
      return q;
    },
  };
  return { sb: sb as never, ranges };
}

describe("끝나지 않은 캠페인 전체 읽기 — 1000행 상한", () => {
  it("1,001행이면 두 번 나눠 읽어 모두 돌려준다", async () => {
    const { sb, ranges } = fakeSb(1001);
    const rows = await loadNotEndedStoreDiscoveryCampaignRows(sb, Date.parse("2026-12-06T00:00:00Z"));
    expect(rows).toHaveLength(1001);
    expect(ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
  });

  it("중간 쪽 읽기가 실패하면 일부를 돌려주지 않고 던진다", async () => {
    const { sb } = fakeSb(2500, 1000);
    await expect(loadNotEndedStoreDiscoveryCampaignRows(sb)).rejects.toThrow("boom");
  });
});
