import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function read(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8");
}

/**
 * DEF-08 — Trade hosts must use Community FIX-8 pool contract:
 * one pool=1 fetch + campaignPool prop (no per-slot fetch).
 * 2026-12-01: 풀 요청은 공용 훅 `useFeedAdPool`(단일 비행 `feed-ad-pool:<query>` · 당겨서 새로고침 1회) 하나로 모았다.
 */
describe("trade feed ad pool wire contract (DEF-08)", () => {
  it("HomeProductList fetches pool=1 and passes campaignPool", () => {
    const src = read("components/home/HomeProductList.tsx");
    expect(src).toMatch(/pool:\s*["']1["']/);
    expect(src).toContain("campaignPool={feedAdPool ?? []}");
    expect(src).toContain('placement: "TRADE_HOME"');
    expect(src).toContain("useFeedAdPool(");
  });

  it("PostListByCategory fetches pool=1 and passes campaignPool", () => {
    const src = read("components/post/PostListByCategory.tsx");
    expect(src).toMatch(/pool:\s*["']1["']/);
    expect(src).toContain("campaignPool={feedAdPool ?? []}");
    expect(src).toContain('placement: "TRADE_CATEGORY"');
    expect(src).toContain("useFeedAdPool(");
  });

  it("공용 풀 훅 = pool 요청 단일 비행", () => {
    const src = read("lib/ads/use-feed-ad-pool.ts");
    expect(src).toContain("runSingleFlight");
    expect(src).toContain("`feed-ad-pool:${query}`");
    expect(src).toContain("/api/feed-ads/active?");
  });

  it("FeedAdBannerCarousel skips HTTP when campaignPool is an array", () => {
    const src = read("components/ads/FeedAdBannerCarousel.tsx");
    expect(src).toContain("const usePool = Array.isArray(campaignPool)");
    expect(src).toMatch(/if \(usePool\) return;/);
  });
});
