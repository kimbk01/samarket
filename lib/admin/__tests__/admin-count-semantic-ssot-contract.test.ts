import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sumAdminQueueCountsForMenuKey } from "@/lib/admin/admin-action-queue-registry";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

/**
 * COUNT SEMANTIC SSOT — TRADE_PROMO_PENDING vs FEED_AD_PENDING_REVIEW consumers.
 * Foundation-locked: Trade ads-applications must not consume Feed counts.
 */
describe("Admin count semantic SSOT contract", () => {
  it("action queue defines TRADE_PROMO_PENDING same filter as Trade Hub", () => {
    const aq = read("lib/admin/admin-action-queue.ts");
    // 마무리 R1: 거래 개요 숫자(admin-trade-overview-counts)는 쓰는 화면이 없어 삭제 — 처리 대기 정의만 본다
    expect(aq).toContain("trade_promo_pending");
    // 재감사 v2 §3: 거래 화면 숫자(trade-metrics)도 같은 함수 countTradePromoPendingHead — 원장 승인 대기 판정 거름
    expect(aq).toMatch(/countTradePromoPendingHead[\s\S]*point_promotion_orders[\s\S]*"domain", "trade"[\s\S]*ADS_RAW_OPS_PENDING_OR_FILTER/);
    expect(read("lib/admin/trade-admin/trade-metrics.ts")).toContain("countTradePromoPendingHead(");
  });

  it("sidebar binds Trade leaf to tradePromoPending and Growth leaf to feedAdPending", () => {
    const sidebar = read("components/admin/sidebar/AdminSidebarItem.tsx");
    expect(sidebar).toContain("sumAdminQueueCountsForMenuKey(item.key, queueCategories)");
    const cats = [
      { key: "trade_promo_pending", count: 3, status: "ok", inTotal: true, nextActor: "admin", listHref: "x" },
      { key: "feed_ad_requests", count: 5, status: "ok", inTotal: true, nextActor: "admin", listHref: "y" },
    ] as const;
    // Regression: Trade leaf must not use Feed count (and vice versa)
    // 광고 어드민 통합 (2026-12-01): 거래 프로모 = 전체 광고, 피드 신청 = 승인 대기 (각자 자기 수만)
    // 감사 3단계 DB8: 전체 광고 메뉴는 모든 광고 목록이라 거래 프로모 승인 대기 배지를 달지 않는다 (그 거름 목록을 여는 메뉴 없음)
    expect(sumAdminQueueCountsForMenuKey("ads-console-all", cats)).toBe(0);
    expect(sumAdminQueueCountsForMenuKey("ads-console-approvals", cats)).toBe(5);
  });

  it("Listing report drill targets Trade product report queue", () => {
    // 거래 Admin 설계 v2 §C-3: 게시물 상세 = TradePostDetailPage, 신고 큐 canonical = /admin/trade/reports
    const detail = read("components/admin/trade/posts/TradePostDetailPage.tsx");
    expect(detail).toContain("/admin/trade/reports?targetId=");
  });

  it("Listing promo drill targets TRADE_PROMO list (구조 확인)", () => {
    // 광고 설계 v4 · 마켓 재감사 v2: 거래 상위노출 canonical = 광고·배너 › 전체 광고 마켓 거름 (옛 /admin/trade/promotions 넘김 없이)
    const detail = read("components/admin/trade/posts/TradePostDetailPage.tsx");
    expect(detail).toContain("/admin/advertising/ads?group=promotion&domain=trade");
    expect(detail).not.toContain("/admin/trade/promotions?postId=");
  });

  it("does not invent Community promo durable badge consumer", () => {
    const sidebar = read("components/admin/sidebar/AdminSidebarItem.tsx");
    expect(sidebar).not.toContain("community-promotions");
    const aq = read("lib/admin/admin-action-queue.ts");
    expect(aq).not.toMatch(/community_promo_pending/);
  });
});
