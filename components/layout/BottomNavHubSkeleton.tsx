"use client";

import { parseTradeMarketCategoryFromSearch } from "@/lib/trade/tabs/trade-market-feed-href";
import type { HubRetentionId } from "@/lib/layout/hub-retention-state";
import { CommunityFeedSkeleton } from "@/components/community/CommunityFeedSkeleton";
import { CommunityUiScope } from "@/components/community/CommunityUiScope";
import {
  ChatFriendSearchRowPlaceholder,
  ChatHubTabRowsPlaceholder,
  ChatListPendingRows,
  HUB_SKELETON_BLOCK,
  HubSkeletonRow,
  MarketListPendingGrid,
  StoresHomeFirstFoldPlaceholder,
} from "@/components/layout/hub-skeleton-parts";
import { useSyncExternalStore } from "react";
import { isDeliveryRecruiting, peekDeliveryLaunchState } from "@/lib/delivery/launch/use-delivery-launch-state";
import { MESSENGER_SPLIT_LIST_PANE_BORDER_CLASS } from "@/lib/ui/messenger-split-pane-layout";
import {
  useStoredHeroBannerCount,
  useStoredStoresHomeBoardHeight,
} from "@/lib/stores/stores-home-first-fold-memory";

/**
 * 하단 탭 이동 중 뼈대 — 계약 v2(`main-bottom-nav-interaction-contract.ts` · Owner 2026-11-15).
 * 누른 프레임에 그 허브의 첫 화면 모양을 회색 블록으로 먼저 보인다(네이버 실측 N1·N3: 이전 화면·흰 화면 없음).
 * 보관 중인 허브는 이 뼈대 대신 보관 화면을 바로 보인다(`HubRetentionStack`). Next 경로가 확정되면 실제 화면으로 바뀐다.
 * 정지 화면(깜빡임 없음) — 네이버와 같음. 글자 없음(언어 무관).
 */
const BLOCK = HUB_SKELETON_BLOCK;
const Row = HubSkeletonRow;

function ChipRow() {
  return (
    <div className="flex gap-2 px-4 py-3">
      {[64, 80, 72, 88].map((w) => (
        <div key={w} className={`h-8 shrink-0 ${BLOCK}`} style={{ width: w }} />
      ))}
    </div>
  );
}

function HomeSkeleton() {
  return (
    <>
      <div className="px-4 pt-3">
        <div className={`h-11 w-full ${BLOCK}`} />
      </div>
      <div className="grid grid-cols-2 gap-3 px-4 py-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`h-28 ${BLOCK}`} />
        ))}
      </div>
      <div className="flex flex-col gap-px">
        <Row thumb />
        <Row thumb />
      </div>
    </>
  );
}

/**
 * LOUNGE(커뮤니티) — 피드가 자체 로딩 때 그리는 것과 **같은 뼈대**(`CommunityFeedSkeleton rows=5`)를 쓴다.
 * 다른 모양을 그리면 경로 확정 뒤 피드 뼈대로 한 번 더 바뀌어 보인다(Samsung 실측 2026-11-15 13:00 — 뼈대 2번 교체).
 * 색·모서리 토큰(`--cm-*`)은 `[data-community-ui]` 범위에만 있으므로 같은 범위(`CommunityUiScope`)로 감싼다 — 없으면 막대가 투명(13:04 실측).
 */
function FeedSkeleton() {
  return (
    <CommunityUiScope>
      <CommunityFeedSkeleton rows={5} />
    </CommunityUiScope>
  );
}

/**
 * DIPICK — 화면 자체 대기(업종판·배너·매장 칸)와 **같은 부품**(`StoresHomeFirstFoldPlaceholder`).
 * 예전 그림은 검색창 막대·배너가 업종판 위·늘 5칸이라 실제 첫 화면과 순서가 달라 한 번 더 바뀌어 보였다.
 * 매장 모집 중이면(이 기기가 마지막으로 받은 배달 오픈 상태) 큰 모집 배너 자리를 그린다 — 서버 그림은 정식 운영 모양.
 * 업종판 높이·상단 배너 수도 이 기기가 마지막으로 그린 값(`stores-home-first-fold-memory`)으로 맞춘다 — 없으면 기본 모양.
 * 측정 표시(`data-stores-perf`)는 달지 않는다 — 첫 그림 측정이 뼈대 시점으로 앞당겨지지 않게.
 */
const noopSubscribe = () => () => {};
function DeliverySkeleton() {
  const recruiting = useSyncExternalStore(
    noopSubscribe,
    () => isDeliveryRecruiting(peekDeliveryLaunchState()),
    () => false
  );
  const boardHeightPx = useStoredStoresHomeBoardHeight();
  const heroCount = useStoredHeroBannerCount();
  return (
    <StoresHomeFirstFoldPlaceholder
      recruiting={recruiting}
      boardHeightPx={boardHeightPx}
      showHero={heroCount !== 0}
      measure={false}
    />
  );
}

/**
 * 채팅 — 목록 줄은 목록 화면 대기(`CommunityMessengerHomeListPane`)와 같은 부품.
 * 태블릿(768px 이상)은 실제 화면처럼 왼쪽 목록 칸 폭(`MESSENGER_SPLIT_LIST_PANE_BORDER_CLASS`)에만 그린다 — CSS 만.
 */
function ChatSkeleton({ targetPath }: { targetPath: string | null | undefined }) {
  /** 주소의 `section` 으로 실제 첫 화면과 같은 머리(대화 = 탭 줄 2개 · 친구 = 1개 + 찾기 줄 · 보관함 = 태블릿만 1개 · 그 밖 1개) */
  const q = new URLSearchParams((targetPath ?? "").split("?")[1] ?? "");
  const section = q.get("section")?.trim() ?? "";
  /** 전체·거래·주문 줄은 칩 「전체」일 때만 (`inbox`/`filter` = unread·pinned, `kind` = trade·delivery 면 없음) */
  const inbox = q.get("inbox")?.trim() || q.get("filter")?.trim() || "";
  const kind = q.get("kind")?.trim() ?? "";
  const chipAll = inbox !== "unread" && inbox !== "pinned" && (kind === "" || kind === "all");
  return (
    <div className={MESSENGER_SPLIT_LIST_PANE_BORDER_CLASS}>
      <div className="flex items-center justify-between px-4 py-3">
        <div className={`h-6 w-24 ${BLOCK}`} />
        <div className="flex gap-3">
          <div className="h-6 w-6 rounded-full bg-sam-surface-muted" />
          <div className="h-6 w-6 rounded-full bg-sam-surface-muted" />
        </div>
      </div>
      <ChatHubTabRowsPlaceholder
        rows={(section === "" || section === "chats") && chipAll ? 2 : 1}
        hideBelowSplit={section === "archive"}
      />
      {section === "friends" ? <ChatFriendSearchRowPlaceholder /> : null}
      <ChatListPendingRows count={7} />
    </div>
  );
}

function MypageSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      <div className="flex items-center gap-3 rounded-ui-rect bg-sam-surface p-4">
        <div className="h-14 w-14 shrink-0 rounded-full bg-sam-surface-muted" />
        <div className="flex flex-1 flex-col gap-2">
          <div className={`h-4 w-1/3 ${BLOCK}`} />
          <div className={`h-3 w-1/4 ${BLOCK}`} />
        </div>
      </div>
      <div className={`h-32 w-full ${BLOCK}`} />
      <div className={`h-24 w-full ${BLOCK}`} />
      <div className={`h-24 w-full ${BLOCK}`} />
    </div>
  );
}

/**
 * 라운지 → 마켓(`/market`) — 실제 목록과 같은 사진 격자 틀(`TRADE_FEED_LIST_WRAP_CLASS`·카드 3줄 규격).
 * 예전에는 라운지 허브라 피드 줄 뼈대를 그려 「줄 뼈대 → 격자 빈 카드 → 사진」으로 한 번 더 바뀌었다
 * (실기 12-03 19:27 · 설계 `docs/audit/resume-network-recovery-audit-2026-12-03.md` §10 E2 · Owner 「네, 구현해」).
 */
function MarketSkeleton({ withTopicRow }: { withTopicRow: boolean }) {
  return (
    <>
      {withTopicRow ? <ChipRow /> : null}
      <MarketListPendingGrid />
    </>
  );
}

/**
 * 마켓 뼈대의 주제 칩 줄 — 실제 화면에 칩 줄이 있는 목적지(1차 카테고리 피드)일 때만.
 * 전체 마켓(`/market`)은 2단 탭 바로 아래 카드라, 칩 줄을 그리면 내용으로 바뀔 때 카드가 약 56px 뜬다
 * (전체 결함 감사 2026-12-04 F2 · 프레임 t1 f042→f045).
 */
function marketTargetHasTopicRow(targetPath: string | null | undefined): boolean {
  const q = (targetPath ?? "").split("?")[1] ?? "";
  return parseTradeMarketCategoryFromSearch(new URLSearchParams(q)) !== "";
}

/** 목적지 주소의 경로가 마켓 첫 화면인가(쿼리 무관) */
function isMarketHubTarget(targetPath: string | null | undefined): boolean {
  const p = ((targetPath ?? "").split("?")[0] ?? "").replace(/\/+$/, "");
  return p === "/market";
}

export function BottomNavHubSkeleton({ hub, targetPath = null }: { hub: HubRetentionId; targetPath?: string | null }) {
  const body = isMarketHubTarget(targetPath) ? (
    <MarketSkeleton withTopicRow={marketTargetHasTopicRow(targetPath)} />
  ) : hub === "home" ? (
      <HomeSkeleton />
    ) : hub === "delivery" ? (
      <DeliverySkeleton />
    ) : hub === "chat" ? (
      <ChatSkeleton targetPath={targetPath} />
    ) : hub === "mypage" ? (
      <MypageSkeleton />
    ) : (
      <FeedSkeleton />
    );
  return (
    <div
      className="min-h-[70dvh] w-full min-w-0 bg-sam-app"
      aria-busy="true"
      data-bottom-nav-hub-skeleton={hub}
    >
      {body}
    </div>
  );
}
