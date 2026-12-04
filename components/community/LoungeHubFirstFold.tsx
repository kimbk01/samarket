"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { parseTradeMarketCategoryFromSearch } from "@/lib/trade/tabs/trade-market-feed-href";
import { CommunityFeedSkeleton } from "@/components/community/CommunityFeedSkeleton";
import { CommunityUiScope } from "@/components/community/CommunityUiScope";
import { HUB_SKELETON_BLOCK as BLOCK } from "@/components/layout/hub-skeleton-parts";
import { MarketListPendingGrid } from "@/components/market/MarketListPendingGrid";
import { moimCls } from "@/components/moim/moim-classes";
import {
  MoimLocalListPlaceholder,
  MoimMineSectionPlaceholder,
  MoimMyContentRowPlaceholder,
  useMoimLocalTitleFromShape,
} from "@/components/moim/MoimListSkeleton";
import { moimHomeShapeMemory } from "@/lib/moim/moim-home-shape-memory";
import { useLoginCookieGuestHint } from "@/lib/auth/login-cookie-hint";
import {
  MarketTopicRowHeaderPlaceholder,
  MarketTopicRowPlaceholderNode,
} from "@/components/market/MarketTopicRowPlaceholder";
import { LoungeEventHeroSlotPlaceholder } from "@/components/community/LoungeEventHeroSlotPlaceholder";
import { PHILIFE_FEED_FILTER_STRIP_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import {
  COMMUNITY_EVENT_HERO_HOST_CLASS,
  MARKET_EVENT_HERO_HOST_CLASS,
} from "@/lib/lounge/lounge-first-fold-classes";
import { APP_MAIN_HEADER_INNER_CLASS } from "@/lib/ui/app-content-layout";
import {
  peekMarketCategoryHasTopicRow,
  useLoungeEventHeroSlot,
  usePhilifeNeighborStripVisible,
  type LoungeEventHeroPlacement,
} from "@/lib/lounge/lounge-first-fold-memory";

/**
 * LOUNGE 첫 화면 자리 부품 — 메뉴(정보 공유 · 마켓 · 모임)마다 하나만 둔다.
 * 하단 탭 뼈대(`BottomNavHubSkeleton`) · `loading.tsx` · 화면 자체 대기가 모두 이 파일의 부품만 부른다
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` C6·§4-6 · Owner 「승인, 구현」 2026-12-05).
 * - 실제 화면의 바깥 틀 클래스를 그대로 쓴다. 블록만 회색 정지 그림(깜빡임 없음), 글자·사진만 빠진다.
 * - 칸 유무는 이 기기가 마지막으로 그린 실제 화면을 따른다(`lounge-first-fold-memory`).
 * - 바탕색은 각 메뉴의 실제 바탕(정보 공유 `--cm-page-bg` · 마켓·모임 `bg-sam-app`) — 색은 누른 프레임에 한 번만 바뀐다(L10).
 */

/* ── 이벤트 배너 칸(L4) ── */

export { COMMUNITY_EVENT_HERO_HOST_CLASS, MARKET_EVENT_HERO_HOST_CLASS };

export { LoungeEventHeroSlotPlaceholder };

function RememberedEventHeroHost({ placement, hostClass }: { placement: LoungeEventHeroPlacement; hostClass: string }) {
  const remembered = useLoungeEventHeroSlot(placement);
  if (!remembered) return null;
  return (
    <div className={hostClass} data-lounge-event-hero-host={placement}>
      <LoungeEventHeroSlotPlaceholder />
    </div>
  );
}

/* ── 정보 공유 ── */

/**
 * 정보 공유 첫 화면 자리 — (기억한) 이벤트 배너 칸 + 피드 뼈대(`CommunityFeedSkeleton`, 실제 여러 열 격자).
 * 피드 자체 대기(`CommunityFeed`)도 같은 뼈대를 쓰고, 배너 칸은 실제 배너 칸이 그 자리에서 이어받는다.
 * 색·모서리 토큰(`--cm-*`)은 `[data-community-ui]` 범위에만 있으므로 같은 범위(`CommunityUiScope`)로 감싼다.
 */
export function PhilifeHubFirstFold() {
  return (
    <CommunityUiScope>
      <RememberedEventHeroHost placement="COMMUNITY_HOME" hostClass={COMMUNITY_EVENT_HERO_HOST_CLASS} />
      <CommunityFeedSkeleton />
    </CommunityUiScope>
  );
}

/**
 * 정보 공유 머리글 「관심이웃 글만 보기」 띠 자리(L2) — 피드가 붙기 전 머리글 대기(`AppStickyHeader`)가 쓴다.
 * 마지막으로 받은 주제 설정에서 띠가 켜져 있었을 때만 그린다(피드는 같은 저장값을 첫 그림 전에 적용).
 * 높이는 실제 띠와 같은 글자로 정한다(글자는 보이지 않게 · 언어·폭에 따라 줄 수가 같다) — 보이는 것은 회색 막대뿐.
 */
export function PhilifeNeighborStripPlaceholder() {
  const { t } = useI18n();
  const visible = usePhilifeNeighborStripVisible();
  if (!visible) return null;
  return (
    <div className={PHILIFE_FEED_FILTER_STRIP_CLASS} aria-hidden data-philife-neighbor-strip-placeholder="">
      <div className={`min-w-0 space-y-1 ${APP_MAIN_HEADER_INNER_CLASS}`}>
        <div className="flex items-center gap-2 px-0 text-[14px]">
          <span className={`h-4 w-4 shrink-0 ${BLOCK}`} />
          <span className="relative">
            <span className="invisible">{t("community_feed_neighbor_filter")}</span>
            <span className={`absolute inset-x-0 top-1/2 h-3.5 -translate-y-1/2 ${BLOCK}`} />
          </span>
        </div>
        <p className="relative text-[13px] leading-[1.45]">
          <span className="invisible">{t("community_feed_neighbor_strip_hint")}</span>
          <span className={`absolute left-0 top-[3px] h-3 w-3/4 ${BLOCK}`} />
        </p>
      </div>
    </div>
  );
}

/* ── 마켓 ── */

/** 목적지 주소의 경로가 마켓 첫 화면인가(쿼리 무관) */
export function isMarketHubTarget(targetPath: string | null | undefined): boolean {
  const p = ((targetPath ?? "").split("?")[0] ?? "").replace(/\/+$/, "");
  return p === "/market";
}

/** 목적지 주소의 1차 카테고리(`category=`), 없으면 "" */
export function marketTargetCategoryKey(targetPath: string | null | undefined): string {
  const q = (targetPath ?? "").split("?")[1] ?? "";
  return parseTradeMarketCategoryFromSearch(new URLSearchParams(q));
}

/**
 * 목적지 카테고리 화면에 주제 칩 줄이 있는가 — 하위 주제가 있는 카테고리만(이번 실행 하위 주제 캐시 → 기기 기억).
 * 실제 칩 줄은 본문이 아니라 **머리글**에 붙는다(`MarketCategoryFeed` → `useRegisterTradeSecondaryTabs`).
 * 예전에는 카테고리면 무조건 본문에 56px 칩 줄을 그려, 하위 주제 없는 카테고리는 카드가 56px 뜨고 있는 카테고리는 46px 머리글 줄이
 * 늦게 붙어 본문이 밀렸다(감사 §9-3-2).
 */
export function marketTargetHasTopicRow(targetPath: string | null | undefined): boolean {
  const key = marketTargetCategoryKey(targetPath);
  return key !== "" && peekMarketCategoryHasTopicRow(key);
}

export { MarketTopicRowHeaderPlaceholder, MarketTopicRowPlaceholderNode };

/**
 * 라운지 → 마켓 첫 화면 자리 — 실제 목록과 같은 사진 격자 틀(`MarketListPendingGrid`).
 * - 전체 마켓(`/market`): (기억한) 이벤트 배너 칸 + 격자 — `HomeProductList` 대기와 같은 칸.
 * - 카테고리(`/market?category=…`): 격자만. 칩 줄은 하위 주제가 있는 카테고리일 때만 **머리글**에 자리를 그린다.
 * `targetPath` 를 모르면(예전 호출) 배너 칸은 그리지 않는다.
 */
export function MarketHubFirstFold({
  withTopicRow,
  targetPath,
}: {
  withTopicRow?: boolean;
  targetPath?: string | null;
}) {
  const categoryKey = targetPath != null ? marketTargetCategoryKey(targetPath) : null;
  const topicRow = withTopicRow ?? (targetPath != null ? marketTargetHasTopicRow(targetPath) : false);
  const marketHome = categoryKey === "";
  return (
    <>
      {topicRow ? <MarketTopicRowHeaderPlaceholder /> : null}
      {marketHome ? <RememberedEventHeroHost placement="TRADE_HOME" hostClass={MARKET_EVENT_HERO_HOST_CLASS} /> : null}
      <MarketListPendingGrid />
    </>
  );
}

/* ── 모임 ── */

/**
 * 모임 첫 화면 자리(L8) — 실제 모임 홈(`MoimTabHome`) 틀: cream 바탕(`moimCls.page`) · 태블릿 640px 열(`moimCls.column`) ·
 * 구역 머리(`moimCls.sectionHead` — 제목 15px·줄 22.5px → 위 16 + 22.5 + 아래 8 = 46.5px) · 정지 목록(`MoimListSkeleton`).
 * 예전에는 피드 뼈대(전체 폭·72px 사진 줄 5개)를 그려 모임 화면으로 바뀔 때 폭·줄·색이 모두 바뀌었다.
 *
 * 회원·손님 모양(남은 위험 설계 판 2 §2-G·§7-2-8): 로그인 쿠키(`useLoginCookieGuestHint`, 서버도 같은 쿠키로 판정)로 고른다.
 * 회원 = 「내 모임」 구역(머리 줄 + 114px 줄, 초대 배지는 그 머리 줄 안) + 「내 글·댓글」 줄(44px) + 동네 모임 · 손님 = 동네 모임만.
 * 실제 화면(`MoimTabHome`)은 회원이면 모임 유무와 무관하게 같은 칸을 늘 그린다 → 데이터가 와도 목록 위치가 그대로다.
 */
export function MoimHubFirstFold() {
  const guest = useLoginCookieGuestHint();
  /** 이 계정이 마지막으로 본 동네 모임 제목·목록 모양 — 없으면 막대·카드 3칸 (실기 2026-12-05 모임 목록 줄어듦·제목 바뀜) */
  const localTitle = useMoimLocalTitleFromShape(moimHomeShapeMemory.useShape());
  const { t } = useI18n();
  return (
    <div className={moimCls.page} data-moim-hub-first-fold={guest ? "guest" : "member"}>
      <div className={moimCls.column}>
        {guest ? null : (
          <>
            <MoimMineSectionPlaceholder />
            <MoimMyContentRowPlaceholder />
          </>
        )}
        <section>
          <div className={moimCls.sectionHead} aria-hidden>
            {localTitle ? (
              <span className={moimCls.sectionTitle}>{localTitle}</span>
            ) : (
              <span className={`${moimCls.sectionTitle} relative`}>
                <span className="invisible">00</span>
                <span className={`absolute left-0 top-1/2 h-4 w-28 -translate-y-1/2 ${BLOCK}`} />
              </span>
            )}
            {localTitle ? (
              <span className={moimCls.sectionLink}>{t("moim_home_sort_recent")}</span>
            ) : (
              <span className={`${moimCls.sectionLink} relative`}>
                <span className="invisible">00</span>
                <span className={`absolute right-0 top-1/2 h-3 w-10 -translate-y-1/2 ${BLOCK}`} />
              </span>
            )}
          </div>
          <MoimLocalListPlaceholder />
        </section>
      </div>
    </div>
  );
}
