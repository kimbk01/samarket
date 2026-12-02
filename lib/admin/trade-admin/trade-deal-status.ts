/**
 * 마켓 어드민 「거래(판매자 ↔ 구매자)」 상태 단일 정의 — 재감사 v2 (docs/audit/admin-trade-market-audit-2026-12-02.md §2-3·§5).
 *
 * 거래 단위 = `product_chats` 1행 (글 1건 × 구매 문의자 1명).
 * 대시보드 카드 · 거래 내역 탭 · 회원 상세 구매 탭이 모두 이 정의만 쓴다 (숫자 = 목록).
 *
 * 운영 값 (2026-12-02): chatting 341 · archived 83 · buyer_confirmed 35 · review_completed 30 · dispute 1.
 */

/** 거래 내역 탭 */
export const TRADE_DEAL_TABS = ["in_progress", "completed", "dispute", "archived", "all"] as const;
export type TradeDealTab = (typeof TRADE_DEAL_TABS)[number];

/** 탭별 `product_chats.trade_flow_status` 값 (all = 조건 없음) */
export const TRADE_DEAL_TAB_FLOW_STATUSES: Record<Exclude<TradeDealTab, "all">, readonly string[]> = {
  in_progress: ["chatting", "seller_marked_done"],
  completed: ["buyer_confirmed", "review_completed"],
  dispute: ["dispute"],
  archived: ["archived"],
};

export function isTradeDealTab(v: unknown): v is TradeDealTab {
  return typeof v === "string" && (TRADE_DEAL_TABS as readonly string[]).includes(v);
}

/**
 * 「구매자 없는 판매완료」 = 글 기준(거래 채팅 기준 아님):
 * `posts.seller_listing_state = 'completed'` 이고 `sold_buyer_id is null`.
 * 게시물 목록 거름 `buyer=none` 과 대시보드 카드가 같은 조건을 쓴다.
 */
export const TRADE_POST_BUYER_FILTERS = ["set", "none", "dispute"] as const;
export type TradePostBuyerFilter = (typeof TRADE_POST_BUYER_FILTERS)[number];

/** 최종 감사 M1: 「분쟁」 = 판매완료 글 중 거래 채팅(`product_chats`)에 분쟁(`trade_flow_status = dispute`)이 있는 글 */
export const TRADE_POST_DISPUTE_FLOW_STATUS = "dispute";

export function parseTradePostBuyerFilter(v: unknown): TradePostBuyerFilter | null {
  return typeof v === "string" && (TRADE_POST_BUYER_FILTERS as readonly string[]).includes(v) ? (v as TradePostBuyerFilter) : null;
}
