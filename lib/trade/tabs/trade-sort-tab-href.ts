/**
 * 마켓 3단 「둘러보기」(최신순) · 「지역」(가까운 순) 주소 — 지금 조건(주제·옵션·위치·가격·상태·검색어)은 그대로 두고 정렬만 바꾼다.
 * `TradePrimaryTabs` 탭 누름과 옆으로 밀기(`resolveTradeSwipeTarget`)가 같이 쓴다.
 */
export type TradeSortTab = "latest" | "near";

export function isTradeNearSortSearch(search: string): boolean {
  const sp = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const s = (sp.get("sort") ?? sp.get("fs") ?? "").trim().toLowerCase();
  return s === "near" || s === "distance";
}

/** 필터 시트 「인기순」 — 켜져 있으면 3단 둘러보기·지역 둘 다 선택 표시 없음 */
export function isTradePopularSortSearch(search: string): boolean {
  const sp = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return (sp.get("sort") ?? sp.get("fs") ?? "").trim().toLowerCase() === "popular";
}

export function buildTradeSortTabHref(search: string, sort: TradeSortTab): string {
  const next = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  next.delete("sort");
  next.delete("fs");
  next.delete("page");
  next.delete("cursor");
  if (sort === "near") next.set("sort", "near");
  const qs = next.toString();
  return qs ? `/market?${qs}` : "/market";
}
