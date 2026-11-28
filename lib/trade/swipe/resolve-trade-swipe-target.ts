import { loungeServiceEntryHref } from "@/lib/lounge/lounge-service-nav";
import { buildTradeSortTabHref, isTradeNearSortSearch } from "@/lib/trade/tabs/trade-sort-tab-href";

export type TradeSwipeDirection = "next" | "prev";

export type TradeSwipeTarget =
  | { kind: "sort"; href: string }
  | { kind: "service"; service: "community" | "moim"; href: string };

/**
 * 마켓 목록 옆으로 밀기 — 라운지 머리글 5판 (Owner 「5판대로 구현」 2026-11-28, 설계 §3-00).
 * 3단에서 목록을 바꾸는 탭만 순서대로: 둘러보기(최신순) ↔ 지역(가까운 순). 「판매」(화면 이동)·「카테고리」(시트)는 건너뛴다.
 * - 다음: 둘러보기 → 지역 → 모임
 * - 이전: 지역 → 둘러보기 → 정보 공유 (마지막으로 보던 주제)
 * 예전 규칙(머리글에 안 보이는 카테고리 순서 → 끝에서 DIPICK)은 폐기.
 */
export function resolveTradeSwipeTarget(search: string, direction: TradeSwipeDirection): TradeSwipeTarget {
  const near = isTradeNearSortSearch(search);
  if (direction === "next") {
    if (!near) return { kind: "sort", href: buildTradeSortTabHref(search, "near") };
    return { kind: "service", service: "moim", href: loungeServiceEntryHref("moim") };
  }
  if (near) return { kind: "sort", href: buildTradeSortTabHref(search, "latest") };
  return { kind: "service", service: "community", href: loungeServiceEntryHref("community") };
}
