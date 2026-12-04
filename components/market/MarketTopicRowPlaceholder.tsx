"use client";

import { useMemo } from "react";
import { HUB_SKELETON_BLOCK } from "@/components/layout/hub-skeleton-parts";
import { useRegisterTradeSecondaryTabs } from "@/contexts/CategoryListHeaderContext";
import { APP_MAIN_HEADER_INNER_CLASS } from "@/lib/ui/app-content-layout";
import { TRADE_SECONDARY_TABS_SHELL_CLASS } from "@/lib/trade/ui/secondary-tabs-surface";
import { DIBAY_SECONDARY_TAB_TRACK_CLASS } from "@/lib/ui/dibay-secondary-tabs";

/**
 * 마켓 카테고리 머리글 주제 칩 줄 자리(감사 L6) — 실제 줄(`MarketCategoryFeed` `secondaryHeaderNode`)과 같은 틀:
 * 셸(위·아래 선 1px) + 줄 안쪽(`APP_MAIN_HEADER_INNER_CLASS`, filter 칩 규격) + 44px 칩 줄(칩 32px) = 46px.
 * 칩은 회색 정지 블록(글자 없음). 하위 주제가 있는 카테고리(이번 실행 캐시 → 기기 기억)일 때만 그린다.
 */
export function MarketTopicRowPlaceholderNode() {
  return (
    <div className={TRADE_SECONDARY_TABS_SHELL_CLASS} data-market-topic-row-placeholder="">
      <div className="flex w-full min-w-0 flex-col">
        <div className={APP_MAIN_HEADER_INNER_CLASS} data-dibay-tab-tier="filter">
          <div className={`${DIBAY_SECONDARY_TAB_TRACK_CLASS} max-w-full`} aria-hidden>
            {[56, 72, 64, 80, 60].map((w, i) => (
              <span key={i} className={`h-8 shrink-0 ${HUB_SKELETON_BLOCK}`} style={{ width: w }} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * 칩 줄 자리를 머리글에 올린다(실제 줄과 같은 등록 자리 `useRegisterTradeSecondaryTabs`). 실제 화면이 붙으면 같은 자리를 실제 줄이 이어받는다.
 * 그릴 필요가 없으면 이 부품을 마운트하지 않는다 — 등록 훅은 꺼질 때 null 을 써서 다른 화면 등록을 지울 수 있다.
 */
export function MarketTopicRowHeaderPlaceholder() {
  const node = useMemo(() => <MarketTopicRowPlaceholderNode />, []);
  useRegisterTradeSecondaryTabs(true, node, "market-topic-row-placeholder");
  return null;
}
