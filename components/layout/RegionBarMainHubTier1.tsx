"use client";

import { CommunityMessengerHeaderActions } from "@/components/community-messenger/CommunityMessengerHeaderActions";
import { type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Search } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { Tier1TitleAreaButton, Tier1TitleWithArea } from "@/components/layout/Tier1TitleAreaButton";
import { TelringHubTitle } from "@/components/layout/TelringHubTitle";
import { TradeHeaderLocationPinButton } from "@/components/trade/TradeHeaderLocationPinButton";
import { parseCommunityNavFromSearchParams } from "@/lib/community/community-nav";
import { moimRoutes } from "@/lib/moim/moim-client-api";
import { requestOpenCommunityAreaSheet, useCommunityAreaTitle } from "@/lib/community/community-area-title-store";
import { Tier1NotificationAnchor } from "@/components/notifications/Tier1NotificationAnchor";
import { MyMypageHeaderActions } from "@/components/my/MyMypageHeaderActions";
import { NAV_DOT_LABEL_KEYS } from "@/lib/main-menu/bottom-nav-config";
import { SectionHeader } from "@/components/layout/sector-header";
import { samTier1HeaderIconCluster } from "@/lib/ui/tier1-header-icon";
import {
  resolveMainTabKeepAliveHub,
  type MainTabKeepAliveHubId,
} from "@/lib/layout/resolve-main-surface";
import { isTradeFloatingMenuSurface } from "@/lib/layout/mobile-top-tier1-rules";
import { useMainTier1ExtrasOptional, type MainTier1ChatActions } from "@/contexts/MainTier1ExtrasContext";
import { useLoginCookieGuestHint } from "@/lib/auth/login-cookie-hint";
import { useClientMembershipState } from "@/hooks/use-client-membership-state";
import { SAM_TIER1_HEADER_ACTION_BTN_CLASS } from "@/lib/ui/tier1-header-icon";
import { useInlineWriteSheetNavigationGuard } from "@/lib/navigation/use-inline-write-sheet-navigation-guard";
import { openGlobalSearchFromHere } from "@/lib/search/global/global-search-navigation-ssot";
import { buildTradeSearchEntryHref } from "@/lib/trade/search/trade-search-paths";

function UnifiedTier1Shell({ children, noLeftSlot = false }: { children: React.ReactNode; noLeftSlot?: boolean }) {
  return (
    <header
      className={`w-full min-w-0 max-w-full shrink-0 overflow-x-hidden sector-header-shell sector-header-shell--embedded${
        noLeftSlot ? " sector-header--no-left-slot" : ""
      }`}
    >
      {children}
    </header>
  );
}

/** 1단 허브 머리글을 쓰는 화면 — 하단 탭 허브 + 모임 홈(커뮤니티 안 세 번째 화면, Owner 「3판대로 구현」 2026-11-12) */
type MainHubTier1Id = Exclude<MainTabKeepAliveHubId, "delivery"> | "moim";

function resolveMainHubId(pathNoQuery: string): MainHubTier1Id | null {
  if (pathNoQuery === "/moim") return "moim";
  const hub = resolveMainTabKeepAliveHub(pathNoQuery);
  if (hub === "community" || hub === "trade" || hub === "chat" || hub === "mypage") return hub;
  /** `/market/[slug]` etc. — same MAIN HUB as Trade keep-alive */
  if (isTradeFloatingMenuSurface(pathNoQuery)) {
    if (pathNoQuery.startsWith("/mypage/")) return "mypage";
    return "trade";
  }
  return null;
}

function defaultRightSlot(hub: MainHubTier1Id, chatActions: MainTier1ChatActions | null): ReactNode {
  if (hub === "moim") {
    return <MoimHeaderRightActions />;
  }
  if (hub === "community") {
    return <CommunityHeaderRightActions />;
  }
  if (hub === "trade") {
    return <TradeHeaderRightActions />;
  }
  if (hub === "mypage") {
    return <MyMypageHeaderActions />;
  }
  return <ChatHeaderRightActions chatActions={chatActions} />;
}

/**
 * telRING 1단 오른쪽 — 머리글이 종을 직접 갖는다(남은 위험 설계 판 2 §2-A).
 * - 회원 모양: 늘 같은 부품·같은 자리. 목록이 동작(`tier1.chatActions`)을 등록하기 전(누른 프레임·목록 대기)은 같은 칸의 그림,
 *   등록 뒤는 버튼 — 종은 다시 붙지 않는다(감사 T7 자리 유지).
 * - 손님 모양(로그인 쿠키 없음): 모든 단계에서 아이콘 없음 — PR 이전 최종 손님 화면과 같다(§7-2-6, 누를 수 없는 아이콘이 남던 결함).
 *   확인이 끝나면 확인 결과를 따른다(쿠키 만료 손님 = 아이콘 없음 · 회원 = 아이콘) — 최종 화면과 같게.
 */
function ChatHeaderRightActions({ chatActions }: { chatActions: MainTier1ChatActions | null }) {
  const guestHint = useLoginCookieGuestHint();
  const membership = useClientMembershipState("telring-tier1-header");
  const guest = membership.status === "checking" ? guestHint : membership.status === "guest";
  if (guest) return null;
  return <CommunityMessengerHeaderActions actions={chatActions} />;
}

/** 대표 헤더 제목 강조 대상 (시안 1) — MY 제외 */
const HUB_TITLE_EMPHASIS: ReadonlySet<MainHubTier1Id> = new Set<MainHubTier1Id>(["community", "trade", "moim", "chat"]);

/**
 * 라운지 3화면(정보 공유·마켓·모임) 1단 제목 = 하단 메뉴 이름 「LOUNGE」 — 2단이 정보 공유·마켓·모임을 보여 주므로
 * 같은 말을 두 번 쓰지 않는다 (라운지 머리글 5판, Owner 「5판대로 구현」 2026-11-28 · telRING 1단 = 「telRING」 과 같은 규칙).
 */
const LOUNGE_TIER1_TITLE_KEY = "nav.community" as const;

function hubTitleKey(hub: MainHubTier1Id) {
  if (hub === "moim" || hub === "community" || hub === "trade") return LOUNGE_TIER1_TITLE_KEY;
  if (hub === "chat") return NAV_DOT_LABEL_KEYS.chat;
  return NAV_DOT_LABEL_KEYS.my;
}

/**
 * MAIN HUB HEADER — Community / Trade / Chat / MyPage.
 * SAME geometry · typography · left title · icon cluster · safe-top (via AppStickyHeader).
 * Domain surface only via `[data-dibay-domain]` / sector tokens.
 * Delivery is NOT this component (SPECIAL HEADER).
 */
export function RegionBarMainHubTier1({ pathNoQuery }: { pathNoQuery: string }) {
  const { t } = useI18n();
  const hub = resolveMainHubId(pathNoQuery);
  const extrasTier1 = useMainTier1ExtrasOptional()?.extras?.tier1;
  const extrasRight = extrasTier1?.rightSlot;
  const chatActions = extrasTier1?.chatActions ?? null;

  if (hub == null) {
    return null;
  }

  /**
   * 정보교환·거래 1단 = 제목 + 「· 동네 ⌄」 (Owner 「3판대로 구현」 2026-11-12, 시안 N3 · 설계 §2-2).
   * 동네 이름이 길어도 들어가게 1단 왼쪽 빈칸(40px)을 없앤다(`sector-header--no-left-slot`, 시·군 1,872개 중 긴 이름 50개 실측).
   * 정보 공유·마켓·모임 2차 메뉴는 머리글 2단 `CommunityTradeSwitchRow` (라운지 머리글 5판 2026-11-28).
   */
  const areaHub = hub === "trade" || hub === "community";
  const baseTitle: ReactNode = areaHub ? (
    <Tier1TitleWithArea
      title={t(LOUNGE_TIER1_TITLE_KEY)}
      area={hub === "community" ? <CommunityTier1AreaButton /> : <TradeHeaderLocationPinButton placement="title" />}
    />
  ) : hub === "chat" ? (
    <TelringHubTitle label={t(hubTitleKey(hub))} />
  ) : (
    t(hubTitleKey(hub))
  );
  /**
   * 대표 헤더 제목 강조 — 정보 공유·마켓·모임·telRING (Owner 2026-11-19 「시안대로 정확히」,
   * 시안 1 `docs/audit/header-title-tabs-2026-11-19/design.html`): 20px · 800 · 자간 −0.03em · 브랜드 초록.
   * MY 는 시안 대상이 아니라 그대로(17px/600). 동네 버튼도 제목과 같은 20px(2026-11-13 같은 크기 규칙).
   */
  const title: ReactNode = HUB_TITLE_EMPHASIS.has(hub) ? (
    <span className="dibay-hub-title" data-dibay-hub-title={hub}>
      {baseTitle}
    </span>
  ) : (
    baseTitle
  );
  /** telRING 은 노드 등록을 쓰지 않는다 — 종 자리 고정(§2-A). 다른 허브는 그대로 */
  const rightSlot = hub === "chat" ? defaultRightSlot(hub, chatActions) : (extrasRight ?? defaultRightSlot(hub, null));

  return (
    /** 다섯 허브 모두 왼쪽 빈칸 없음 — 제목 시작선 통일 (헤더 SSOT 1단계, Owner 2026-11-13) */
    <UnifiedTier1Shell noLeftSlot>
      <SectionHeader embedded titleAlign="left" title={title} rightSlot={rightSlot} />
    </UnifiedTier1Shell>
  );
}

function CommunityHeaderRightActions() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <div className={`${samTier1HeaderIconCluster} community-tier1-header-actions`}>
      <button
        type="button"
        data-global-search-open="community"
        className={`${SAM_TIER1_HEADER_ACTION_BTN_CLASS} rounded-ui-rect bg-sam-surface active:scale-[0.98] active:opacity-90`}
        aria-label={t("common_search")}
        onClick={() => openGlobalSearchFromHere(router, { domain: "community" })}
      >
        <Search className="h-4 w-4 text-sam-fg" aria-hidden />
      </button>
      {/* 글쓰기 = 목록 오른쪽 아래 떠 있는 버튼(`PhilifeComposeFab`) · 주소 = 제목 뒤 「· 동네 ⌄」 시트 (Owner 「3판대로 구현」 2026-11-12) */}
      <Tier1NotificationAnchor surface="bottom_nav_community" />
    </div>
  );
}

/** 모임 홈 1단 오른쪽 — 모임 찾기(본문 검색칸을 옮김) · 알림 (Owner 「3판대로 구현」 2026-11-12) */
function MoimHeaderRightActions() {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <div className={`${samTier1HeaderIconCluster} gap-2`}>
      <button
        type="button"
        data-moim-search-open="true"
        className={`${SAM_TIER1_HEADER_ACTION_BTN_CLASS} rounded-ui-rect bg-sam-surface active:scale-[0.98] active:opacity-90`}
        aria-label={t("moim_search_open_aria")}
        onClick={() => router.push(moimRoutes.search)}
      >
        <Search className="h-4 w-4 text-sam-fg" aria-hidden />
      </button>
      <Tier1NotificationAnchor surface="bottom_nav_community" />
    </div>
  );
}

/** 정보교환 1단 「· 동네 ⌄」 — 값은 피드가 알려 주고(`community-area-title-store`), 누르면 피드의 「보는 동네」 시트를 연다 */
function CommunityTier1AreaButton() {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  const area = useCommunityAreaTitle();
  /** 피드가 붙기 전 첫 화면은 주소(`nav=local`)로 판단 */
  const active = area.active ?? parseCommunityNavFromSearchParams(searchParams).kind === "local";
  const label = active ? area.label || t("community_feed_mode_local") : t("community_area_all");
  return (
    <Tier1TitleAreaButton
      label={label}
      active={active}
      ariaLabel={t("community_area_title_aria", { label })}
      onClick={requestOpenCommunityAreaSheet}
    />
  );
}

function TradeHeaderRightActions() {
  const { t } = useI18n();
  const router = useRouter();
  const { guardBeforeNavigate } = useInlineWriteSheetNavigationGuard();

  /** 재설계 4-1: 거래 돋보기 = 거래 전용 찾기(지금 목록 조건 유지). 다른 도메인 돋보기는 전역 검색 그대로. */
  const goToTradeSearch = () => {
    const onList = typeof window !== "undefined" && window.location.pathname === "/market";
    const href = buildTradeSearchEntryHref(onList ? window.location.search : "");
    if (!guardBeforeNavigate(href)) return;
    router.push(href);
  };

  /** 거래 E (Owner 2026-10-28, Marketplace 형태): 헤더에 「판매하기」를 두지 않는다 — 판매는 탭 줄 「판매」 탭 */
  return (
    <div className={`${samTier1HeaderIconCluster} gap-2`}>
      <button
        type="button"
        data-trade-search-open="true"
        className={`${SAM_TIER1_HEADER_ACTION_BTN_CLASS} rounded-ui-rect bg-sam-surface active:scale-[0.98] active:opacity-90`}
        aria-label={t("trade_search_placeholder")}
        onClick={goToTradeSearch}
      >
        <Search className="h-4 w-4 text-sam-fg" aria-hidden />
      </button>
      <Tier1NotificationAnchor surface="bottom_nav_my" />
    </div>
  );
}
