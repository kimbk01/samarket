"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { CommunityMessengerHome } from "@/components/community-messenger/CommunityMessengerHome";
import { CommunityMessengerHomeReturnConsume } from "@/components/community-messenger/CommunityMessengerHomeReturnConsume";
import { MessengerPillarChatsSegment } from "@/components/community-messenger/MessengerPillarChatsSegment";
import {
  ChatHubListPaneForPath,
  PillarChatListPendingFold,
} from "@/components/community-messenger/MessengerHubPendingParts";
import type { MessengerSplitListScope } from "@/lib/community-messenger/messenger-split-list-scope";

/**
 * 768px+ split 좌측 목록 — pathname·cm_list 로 inbox / trade / delivery 전환.
 * Domain list authority: trade/delivery MUST use Domain canary (same as mobile),
 * not CommunityMessengerHome pillar filter over hub bootstrap (commerce rows stripped).
 */
function MessengerSplitListPaneBody({ scope }: { scope: MessengerSplitListScope }) {
  const searchParams = useSearchParams();
  if (scope === "trade" || scope === "delivery") {
    return <MessengerPillarChatsSegment pillar={scope} />;
  }

  const tab = searchParams.get("tab")?.trim() || undefined;
  const section = searchParams.get("section")?.trim() || undefined;
  const filter = searchParams.get("filter")?.trim() || undefined;
  const kind = searchParams.get("kind")?.trim() || undefined;

  return (
    <CommunityMessengerHome
      tabletSplitListOnly
      pillar={null}
      initialTab={tab}
      initialSection={section}
      initialFilter={filter}
      initialKind={kind}
    />
  );
}

export function MessengerSplitListPane({ scope }: { scope: MessengerSplitListScope }) {
  return (
    /**
     * 대체 그림 = 같은 칸의 첫 화면 자리 부품 — 예전 null 이라 빈 칸이 낄 수 있었다(전체 감사 2026-12-05 T9).
     * 검색값을 기다리는 동안이라 대화는 기본 모양(대화 + 전체).
     */
    <Suspense
      fallback={
        <>
          <CommunityMessengerHomeReturnConsume />
          {scope === "trade" || scope === "delivery" ? (
            <PillarChatListPendingFold pillar={scope} />
          ) : (
            <ChatHubListPaneForPath targetPath="/community-messenger" />
          )}
        </>
      }
    >
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <MessengerSplitListPaneBody key={scope} scope={scope} />
      </div>
    </Suspense>
  );
}
