/**
 * 재감사 v2 §6-c — 신고된 피드 광고 목록이 처리 대기 숫자(`feed_ad_reports` = 처리 대기 신고가 있는 광고 수)와 같은 조건으로 끝까지 읽는다.
 * 예전: 최근 신고 1,000건만 모아서, 그보다 오래된 처리 대기 신고의 광고는 목록에서 빠졌다(숫자는 셈).
 */
import { describe, expect, it, vi } from "vitest";
import { makeMemorySupabase, type MemRow } from "@/lib/admin/__tests__/helpers/postgrest-memory-fake";

vi.mock("server-only", () => ({}));

const pad = (n: number) => String(n).padStart(6, "0");

function fixture(): MemRow[] {
  const rows: MemRow[] = [];
  // 가장 오래된 처리 대기 신고 1건 (광고 OLD)
  rows.push({ id: "r-000000", target_type: "feed_ad", target_id: "OLD", status: "pending", created_at: "2026-01-01T00:00:00Z" });
  // 그 뒤 처리 끝난 신고 1,500건 (광고 DONE)
  for (let i = 1; i <= 1500; i += 1) {
    rows.push({
      id: `r-${pad(i)}`,
      target_type: "feed_ad",
      target_id: "DONE",
      status: "resolved",
      created_at: `2026-06-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
    });
  }
  return rows;
}

describe("listReportedFeedAds — 처리 대기 숫자와 같은 조건으로 끝까지 (§6-c)", () => {
  it("최근 1,000건 밖의 처리 대기 신고 광고도 목록에 있다", async () => {
    const m = makeMemorySupabase({
      tables: { reports: fixture(), feed_ad_campaigns: [], platform_promotion_distributions: [], feed_ad_requests: [], profiles: [] },
    });
    const { listReportedFeedAds } = await import("@/lib/ads/sanctions/sanction-reads");
    const res = await listReportedFeedAds(m.sb as never, { scope: "open" });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.rows.map((r) => r.campaignId)).toEqual(["OLD"]);
    const all = await listReportedFeedAds(m.sb as never, { scope: "all" });
    if (!all.ok) throw new Error("load");
    expect(all.rows.find((r) => r.campaignId === "DONE")?.reportCount).toBe(1500);
  });
});
