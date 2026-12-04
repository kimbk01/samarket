import { DibaySecondaryTabRowSkeleton } from "@/components/ui/DibaySecondaryTabRowSkeleton";
import { TRADE_FEED_LIST_WRAP_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import { TRADE_CARD_ROWS_CLASS, TRADE_FEED_THUMB_BOX_CLASS } from "@/lib/posts/trade-feed-layout-classes";
import {
  DELIVERY_AD_BANNER_CONTENT_MAX_CLASS,
  deliveryAdBannerAspectStyle,
  inventoryViewFromKey,
} from "@/lib/stores/advertising/delivery-ad-banner-contract";
import { STORES_HOME_CONTENT_COLUMN_CLASS, STORES_HOME_STACK } from "@/lib/stores/stores-home-ui";

/**
 * 허브 대기 그림 공용 부품 — 하단 탭 뼈대(`BottomNavHubSkeleton`)와 각 화면 자체 대기가 **같은 부품**을 쓴다.
 * 탭 뼈대 → 화면 대기 → 내용 사이에 모양이 한 번 더 바뀌면 그것이 깜박임이다
 * (설계 `docs/audit/app-resume-hub-flicker-design-2026-12-04.md` 판 2 · Owner 「승인, 구현」 2026-12-04).
 * 정지 그림(깜빡임 없음) · 글자 없음(언어 무관) · CSS 만(화면 폭을 JS 로 재지 않음 → 서버·첫 그림 일치).
 */
export const HUB_SKELETON_BLOCK = "rounded-ui-rect bg-sam-surface-muted";

export function HubSkeletonRow({ avatar = false, thumb = false }: { avatar?: boolean; thumb?: boolean }) {
  return (
    <div className="flex items-center gap-3 bg-sam-surface px-4 py-3">
      {avatar ? <div className="h-11 w-11 shrink-0 rounded-full bg-sam-surface-muted" /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className={`h-4 w-2/3 ${HUB_SKELETON_BLOCK}`} />
        <div className={`h-3 w-5/6 ${HUB_SKELETON_BLOCK}`} />
      </div>
      {thumb ? <div className={`h-16 w-16 shrink-0 ${HUB_SKELETON_BLOCK}`} /> : null}
    </div>
  );
}

/**
 * 채팅 목록 줄 — 실제 줄과 같은 크기.
 * - 일반 대화: 줄 72px · 사진 48px 원 (`app/messenger-presentation.css` 기본 행)
 * - 거래 채팅(`trade`) 84px · 주문 채팅(`delivery`) 72px · 네모 사진
 */
export function ChatListPendingRows({
  count = 7,
  variant = "avatar",
}: {
  count?: number;
  variant?: "avatar" | "trade" | "delivery";
}) {
  const square = variant !== "avatar";
  const rowH = variant === "trade" ? "h-[84px]" : "h-[72px]";
  return (
    <div className="flex flex-col" data-chat-list-pending-rows={square ? "square" : "avatar"}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={`flex ${rowH} items-center gap-3 bg-sam-surface px-4`}>
          <div className={`h-12 w-12 shrink-0 bg-sam-surface-muted ${square ? "rounded-ui-rect" : "rounded-full"}`} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className={`h-4 w-2/3 ${HUB_SKELETON_BLOCK}`} />
            <div className={`h-3 w-5/6 ${HUB_SKELETON_BLOCK}`} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * telRING 첫 화면 머리 — 실제와 같은 44px 밑줄 탭 줄(대화·친구·통화 / 전체·거래·주문).
 * 예전 뼈대는 56px 칩 줄 1개, 화면 대기는 탭 줄 없음이라 목록이 오며 줄이 위아래로 움직였다 (재감사 2026-12-04).
 * `hideBelowSplit` — 휴대폰(768px 미만) 보관함처럼 태블릿에서만 탭 줄이 있는 화면(CSS 만).
 */
export function ChatHubTabRowsPlaceholder({ rows, hideBelowSplit = false }: { rows: 0 | 1 | 2; hideBelowSplit?: boolean }) {
  if (rows === 0) return null;
  return (
    <div className={hideBelowSplit ? "hidden min-[768px]:block" : undefined} data-chat-hub-tab-rows-placeholder={rows}>
      <DibaySecondaryTabRowSkeleton bordered />
      {rows === 2 ? <DibaySecondaryTabRowSkeleton bordered /> : null}
    </div>
  );
}

/** 친구 탭 찾기 줄 자리 — 실제: 탭 줄과 간격 8 · 입력칸 38 · 아래 6 (`MessengerHomeMainSections`·`MessengerHomeInlineFriendSearch`) */
export function ChatFriendSearchRowPlaceholder() {
  return (
    <div
      className="box-border pb-1.5 pl-[max(1rem,var(--safe-left))] pr-[max(1rem,var(--safe-right))] pt-2"
      data-cm-pending-friend-search
    >
      <div className="h-[38px] w-full bg-sam-surface-muted" />
    </div>
  );
}

/**
 * 마켓(`/market`) 사진 격자 — 실제 목록과 같은 틀(`TRADE_FEED_LIST_WRAP_CLASS`·카드 3줄 규격).
 * 하단 탭 뼈대와 `HomeProductList` 대기가 함께 쓴다(예전: 격자 뼈대 → 흰 스피너 → 카드).
 */
export function MarketListPendingGrid({ marker = "1" }: { marker?: string }) {
  return (
    <ul className={TRADE_FEED_LIST_WRAP_CLASS} data-bottom-nav-hub-skeleton-market={marker} aria-hidden>
      {Array.from({ length: 6 }, (_, i) => (
        <li key={i}>
          <div className={TRADE_FEED_THUMB_BOX_CLASS} />
          <div className={TRADE_CARD_ROWS_CLASS}>
            <div className={`h-4 w-1/2 ${HUB_SKELETON_BLOCK}`} />
            <div className={`h-3.5 w-5/6 ${HUB_SKELETON_BLOCK}`} />
            <div className={`h-3 w-2/5 ${HUB_SKELETON_BLOCK}`} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ── DIPICK(`/stores`) 첫 화면 — 하단 탭 뼈대와 화면 자체 대기가 같은 칸을 쓴다 (설계 2-1) ── */

/**
 * 업종판 자리 — 실제 판(`DeliveryHomeMenuBoard`)과 같은 규격으로 짠 정지 그림:
 * 탭 줄(위 14 · 글자 17 · 아래 8 · 선 1) → 아이콘 판(위아래 14 · 46px 아이콘 + 5 + 이름 13px×1.25, 줄 간격 14, 2줄) → 아래 8px 회색 띠.
 * 이 기기가 마지막으로 그린 판 높이(대표 카드·매장 바로가기 줄 포함)를 알면 그 높이로 고정한다(`heightPx`).
 * 예전 196px 고정은 실제 판(약 224px, 바로가기 줄이 있으면 더 큼)보다 작아 판이 오며 아래를 밀었다 (재감사 2026-12-04).
 */
export function StoresHomeBoardPlaceholder({
  heightPx = null,
  measure = true,
}: {
  heightPx?: number | null;
  measure?: boolean;
}) {
  return (
    <div
      className="w-full overflow-hidden bg-white"
      style={heightPx != null ? { height: heightPx } : undefined}
      aria-busy="true"
      data-delivery-home-board-skeleton={measure ? "" : "hub"}
    >
      <div className="flex gap-[16px] border-b border-[color:#E4E6E8] px-[var(--delivery-page-x)] pt-[14px]">
        {[52, 40, 64, 56].map((w) => (
          <div key={w} className="shrink-0 pb-[8px]">
            <div className={`h-[17px] ${HUB_SKELETON_BLOCK}`} style={{ width: w }} />
          </div>
        ))}
      </div>
      <div className="px-[var(--delivery-page-x)] py-[14px]">
        <div className="grid grid-cols-5 gap-x-1 gap-y-[14px]">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="flex min-w-0 flex-col items-center gap-[5px]">
              <div className="h-[46px] w-[46px] rounded-[12px] bg-sam-surface-muted" />
              <div className="flex h-[16.25px] w-full items-center justify-center">
                <div className={`h-3 w-10 ${HUB_SKELETON_BLOCK}`} />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="h-2 w-full bg-[#F3F5F7]" />
    </div>
  );
}

/**
 * 히어로 배너 자리 — 실제 배너와 같은 비율(재고 `STORES_HOME_HERO`)·같은 최대 폭. 예전 140px 상자는 태블릿에서 배너가 오며 아래를 밀었다.
 * `measure=false`(하단 탭 뼈대) 면 첫 그림 측정 표시(`data-stores-perf`)를 달지 않는다.
 */
export function StoresHomeHeroPlaceholder({ measure = true }: { measure?: boolean }) {
  return (
    <div
      className={`${DELIVERY_AD_BANNER_CONTENT_MAX_CLASS} relative w-full overflow-hidden rounded-[var(--delivery-radius)] bg-sam-surface-muted`}
      style={deliveryAdBannerAspectStyle(inventoryViewFromKey("STORES_HOME_HERO"))}
      data-stores-perf={measure ? "hero" : undefined}
      data-stores-home-hero="loading"
      aria-hidden
    />
  );
}

/** 매장 목록 자리 — 첫 화면 높이(`min-h-[min(48vh,420px)]`)를 지키는 정지 매장 카드 줄 */
export function StoresHomeFeedCardsPlaceholder() {
  return (
    <div
      className="flex min-h-[min(48vh,420px)] flex-col gap-3"
      aria-busy="true"
      data-stores-home-feed-pending-blank="true"
    >
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className={`h-[72px] w-[72px] shrink-0 ${HUB_SKELETON_BLOCK}`} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className={`h-4 w-1/2 ${HUB_SKELETON_BLOCK}`} />
            <div className={`h-3 w-3/4 ${HUB_SKELETON_BLOCK}`} />
            <div className={`h-3 w-1/3 ${HUB_SKELETON_BLOCK}`} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * 매장 모집 중 첫 화면 자리 — 화면 위 큰 모집 배너(배경 `bg-sam-primary`) 자리.
 * 실제 배너는 화면 높이에 맞춰 JS 로 크기를 정하므로(`useFitViewportImageHeight`) 같은 크기는 아니다 — 같은 색 큰 칸으로 잡는다.
 */
export function StoresHomeRecruitingHeroPlaceholder() {
  return (
    <div className={`${STORES_HOME_CONTENT_COLUMN_CLASS} px-[var(--delivery-page-x)] pt-2`} aria-hidden data-stores-home-recruiting-placeholder>
      <div className="min-h-[min(58dvh,480px)] w-full rounded-ui-rect bg-sam-primary" />
    </div>
  );
}

/**
 * DIPICK 하단 탭 뼈대 — 실제 첫 화면 순서·간격(`StoresHomeHub` 와 같은 열·`STORES_HOME_STACK`).
 * - 정식 운영: 업종판 → 히어로 배너(이 기기가 마지막으로 받은 배너가 0개면 없음) → 매장 카드 (검색창은 머리글이 그린다)
 * - 매장 모집 중(이 기기가 마지막으로 받은 배달 오픈 상태): 큰 모집 배너가 화면 위를 차지한다
 */
export function StoresHomeFirstFoldPlaceholder({
  recruiting,
  boardHeightPx = null,
  showHero = true,
  measure = true,
}: {
  recruiting: boolean;
  boardHeightPx?: number | null;
  showHero?: boolean;
  measure?: boolean;
}) {
  if (recruiting) return <StoresHomeRecruitingHeroPlaceholder />;
  return (
    <>
      <StoresHomeBoardPlaceholder heightPx={boardHeightPx} measure={measure} />
      <div className={`${STORES_HOME_CONTENT_COLUMN_CLASS} ${STORES_HOME_STACK} px-[var(--delivery-page-x)] pt-1`}>
        {showHero ? <StoresHomeHeroPlaceholder measure={measure} /> : null}
        <StoresHomeFeedCardsPlaceholder />
      </div>
    </>
  );
}
