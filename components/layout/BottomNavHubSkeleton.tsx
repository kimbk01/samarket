"use client";

import { parseTradeMarketCategoryFromSearch } from "@/lib/trade/tabs/trade-market-feed-href";
import type { HubRetentionId } from "@/lib/layout/hub-retention-state";
import { CommunityFeedSkeleton } from "@/components/community/CommunityFeedSkeleton";
import { CommunityUiScope } from "@/components/community/CommunityUiScope";
import { TRADE_FEED_LIST_WRAP_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import { TRADE_CARD_ROWS_CLASS, TRADE_FEED_THUMB_BOX_CLASS } from "@/lib/posts/trade-feed-layout-classes";

/**
 * 하단 탭 이동 중 뼈대 — 계약 v2(`main-bottom-nav-interaction-contract.ts` · Owner 2026-11-15).
 * 누른 프레임에 그 허브의 첫 화면 모양을 회색 블록으로 먼저 보인다(네이버 실측 N1·N3: 이전 화면·흰 화면 없음).
 * 보관 중인 허브는 이 뼈대 대신 보관 화면을 바로 보인다(`HubRetentionStack`). Next 경로가 확정되면 실제 화면으로 바뀐다.
 * 정지 화면(깜빡임 없음) — 네이버와 같음. 글자 없음(언어 무관).
 */
const BLOCK = "rounded-ui-rect bg-sam-surface-muted";

function Row({ avatar = false, thumb = false }: { avatar?: boolean; thumb?: boolean }) {
  return (
    <div className="flex items-center gap-3 bg-sam-surface px-4 py-3">
      {avatar ? <div className="h-11 w-11 shrink-0 rounded-full bg-sam-surface-muted" /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className={`h-4 w-2/3 ${BLOCK}`} />
        <div className={`h-3 w-5/6 ${BLOCK}`} />
      </div>
      {thumb ? <div className={`h-16 w-16 shrink-0 ${BLOCK}`} /> : null}
    </div>
  );
}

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

function DeliverySkeleton() {
  return (
    <>
      <div className="px-4 pt-3">
        <div className={`h-11 w-full ${BLOCK}`} />
      </div>
      <div className="px-4 py-3">
        <div className={`h-40 w-full ${BLOCK}`} />
      </div>
      <div className="grid grid-cols-5 gap-3 px-4 py-2">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="flex flex-col items-center gap-2">
            <div className={`h-12 w-12 ${BLOCK}`} />
            <div className={`h-3 w-10 ${BLOCK}`} />
          </div>
        ))}
      </div>
    </>
  );
}

function ChatSkeleton() {
  return (
    <>
      <div className="flex items-center justify-between px-4 py-3">
        <div className={`h-6 w-24 ${BLOCK}`} />
        <div className="flex gap-3">
          <div className="h-6 w-6 rounded-full bg-sam-surface-muted" />
          <div className="h-6 w-6 rounded-full bg-sam-surface-muted" />
        </div>
      </div>
      <ChipRow />
      <div className="flex flex-col gap-px">
        {Array.from({ length: 7 }, (_, i) => (
          <Row key={i} avatar />
        ))}
      </div>
    </>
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
      <ul className={TRADE_FEED_LIST_WRAP_CLASS} data-bottom-nav-hub-skeleton-market="1">
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i}>
            <div className={TRADE_FEED_THUMB_BOX_CLASS} />
            <div className={TRADE_CARD_ROWS_CLASS}>
              <div className={`h-4 w-1/2 ${BLOCK}`} />
              <div className={`h-3.5 w-5/6 ${BLOCK}`} />
              <div className={`h-3 w-2/5 ${BLOCK}`} />
            </div>
          </li>
        ))}
      </ul>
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
      <ChatSkeleton />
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
