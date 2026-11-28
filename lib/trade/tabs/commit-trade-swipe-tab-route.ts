import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { goLoungeService } from "@/lib/lounge/lounge-service-nav";
import { setMainAppScrollTop } from "@/lib/layout/main-app-scroll-root";
import {
  resolveTradeSwipeTarget,
  type TradeSwipeDirection,
} from "@/lib/trade/swipe/resolve-trade-swipe-target";

export type CommitTradeSwipeTabRouteArgs = {
  search: string;
  direction: TradeSwipeDirection;
  guardBeforeNavigate: (nextHref?: string) => boolean;
  router: Pick<AppRouterInstance, "replace">;
};

/**
 * 마켓 목록 옆으로 밀기 커밋 — 정렬 탭 안은 「둘러보기·지역」 탭 누름과 같은 `replace`, 끝은 라운지 메뉴 이동(`goLoungeService`).
 */
export function commitTradeSwipeTabRoute(args: CommitTradeSwipeTabRouteArgs): boolean {
  const target = resolveTradeSwipeTarget(args.search, args.direction);
  if (!args.guardBeforeNavigate(target.href)) return false;
  if (target.kind === "sort") {
    setMainAppScrollTop(0);
    args.router.replace(target.href, { scroll: false });
    return true;
  }
  goLoungeService(args.router, "trade", target.service, target.href);
  return true;
}
