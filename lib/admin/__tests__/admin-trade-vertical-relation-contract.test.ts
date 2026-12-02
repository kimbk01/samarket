import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

/**
 * Slice 2 — TRADE vertical relation chain (presentation only).
 * Listing → Flow → Conversation → Reports → Promo. No writer redesign.
 */
describe("Admin Trade vertical relation contract", () => {
  it("Hub product-report ops lands on trade report queue", () => {
    // 거래 Admin 설계 v2 §E: 허브 = TradeDashboardPage, 신고 큐 canonical = /admin/trade/reports
    const hub = read("components/admin/trade/dashboard/TradeDashboardPage.tsx");
    expect(hub).toContain("/admin/trade/reports?tab=open");
    // 마켓 재감사 v2 (시안 「마켓 대시보드」): 카드 이름 「처리할 거래 신고」 + 「마켓 범위만」
    expect(hub).toContain('label={t("admin_trade_v2_a_dash_open_reports")}');
    // 추가 감사 F2: 숫자 = 거래글+회원 + 거래 채팅(3탭 합계), 탭마다 링크
    expect(hub).toContain("sumN(pending?.openReports, market.reportScopes.openChat)");
    expect(hub).toContain("<ReportScopeLinks");
    expect(read("lib/i18n/catalog/admin-trade-market-v2-a.ts")).toContain('admin_trade_v2_a_dash_open_reports: "처리할 거래 신고"');
  });

  it("Trade Flow sessions link Admin listing + Admin trade chat", () => {
    const flow = read("components/admin/trade-flow/AdminTradeFlowPage.tsx");
    expect(flow).toContain("/admin/products/");
    // 설계 v2 §8 · 재감사 v2 B-4: 거래 내역 → Admin 방 상세 (trade-deal-links). 사용자 앱 방은 열지 않는다.
    expect(flow).toContain("adminTradeDealChatHref(");
    expect(flow).not.toContain("tradeChatNotificationHref");
    expect(read("lib/admin/trade-flow/trade-deal-links.ts")).toContain("/admin/chats/${encodeURIComponent(row.id)}");
  });

  it("Trade chat table links listing admin detail", () => {
    const table = read("components/admin/chats/AdminChatTable.tsx");
    expect(table).toContain("/admin/products/");
  });

  it("does not invent trade_post_ads drill from listing detail", () => {
    const detail = read("components/admin/trade/posts/TradePostDetailPage.tsx");
    expect(detail).not.toContain("/admin/trade-post-ads");
  });
});
