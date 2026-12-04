import { Suspense } from "react";
import { CommunityMessengerHomeReturnConsume } from "@/components/community-messenger/CommunityMessengerHomeReturnConsume";
import { MessengerHubRouteGate } from "@/components/community-messenger/MessengerHubRouteGate";
import { ChatHubListPaneForPath } from "@/components/community-messenger/MessengerHubPendingParts";

type MessengerSearch = {
  tab?: string;
  section?: string;
  filter?: string;
  inbox?: string;
  kind?: string;
  from?: string;
};

/**
 * 메신저 홈 RSC 는 **부트스트랩을 기다리지 않는다**.
 * 서버에서 DB·집계를 끝낼 때까지 HTML 이 막히면 탭 전환이 "멈춤"으로 보이므로,
 * 셸은 즉시 내리고 데이터는 `useCommunityMessengerHomeBootstrap` 이
 * `peekBootstrapCache`·`GET /api/community-messenger/bootstrap` 로만 맞춘다.
 *
 * `?from=delivery` / `?from=trade` — 1단 헤더 뒤로가기·세션 출처(`messenger-entry-origin`)용.
 * 인박스 채팅 목록 필터(`kind`)는 URL `kind`/`filter` 만 따른다 — `from` 으로 kind 를 강제하지 않는다.
 * (거래·배달 묶음은 `kind=all` 인박스 상단 pillar 행으로 노출)
 */
async function CommunityMessengerPageBody({ searchParamsPromise }: { searchParamsPromise: Promise<MessengerSearch> }) {
  const { tab, section, filter, inbox, kind, from: _from } = await searchParamsPromise;
  void _from;
  return (
    <MessengerHubRouteGate
      initialTab={tab}
      initialSection={section}
      initialFilter={inbox || filter}
      initialKind={kind}
    />
  );
}

export default function CommunityMessengerPage({
  searchParams,
}: {
  searchParams: Promise<MessengerSearch>;
}) {
  return (
    /**
     * 대체 그림 = 첫 화면 자리 부품(목록 칸) — 예전 null 이라 빈 화면이 낄 수 있었다(전체 감사 2026-12-05 T9).
     * 검색값을 기다리는 동안이라 실제 탭 주소의 기본 모양(대화 + 전체). 휴대폰만 보인다(태블릿은 셸이 본문을 그리지 않음).
     */
    <Suspense
      fallback={
        <>
          <CommunityMessengerHomeReturnConsume />
          <ChatHubListPaneForPath targetPath="/community-messenger" />
        </>
      }
    >
      <CommunityMessengerPageBody searchParamsPromise={searchParams} />
    </Suspense>
  );
}
