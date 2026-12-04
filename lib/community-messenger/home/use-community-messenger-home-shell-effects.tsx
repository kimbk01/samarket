"use client";

import { messengerInPlaceUrlRouter } from "@/lib/community-messenger/messenger-url-in-place";
import type { Dispatch, MutableRefObject, ReactNode, SetStateAction } from "react";
import {
  sameMainTier1ExtrasState,
  type MainTier1ChatActions,
  type MainTier1ExtrasState,
} from "@/contexts/MainTier1ExtrasContext";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { ReadonlyURLSearchParams } from "next/navigation";
import { usePathname } from "next/navigation";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  isCommunityMessengerIncomingCallBannerEnabled,
  isCommunityMessengerIncomingCallSoundEnabled,
  readCommunityMessengerLocalSettings,
  type CommunityMessengerLocalSettings,
} from "@/lib/community-messenger/preferences";
import { RECENT_SEARCHES_STORAGE_KEY } from "@/lib/community-messenger/home/community-messenger-home-constants";
import {
  readDismissedCommunityMessengerNotificationIds,
} from "@/lib/community-messenger/community-messenger-home-notification-dismiss-storage";
import {
  fetchMeNotificationSettingsSnapshot,
} from "@/lib/me/fetch-me-notification-settings-client";
import { scheduleStartupApiDeferred } from "@/lib/http/startup-api-scheduler";
import {
  MESSENGER_MAIN_SECTION_TAB_ORDER,
  messengerChatFiltersToSearchParams,
  messengerSectionLabel,
  resolveMessengerChatFilters,
  resolveMessengerSection,
  type MessengerChatInboxFilter,
  type MessengerChatKindFilter,
  type MessengerMainSection,
} from "@/lib/community-messenger/messenger-ia";
import { shouldApplyMessengerUrlSectionSync } from "@/lib/community-messenger/messenger-home-section-slide";
import {
  isMessengerHomeSubScreenSearch,
  messengerSubScreenBackHref,
  messengerSubScreenTitleKey,
  messengerRoomHrefWithoutSubScreen,
  parseMessengerSubScreen,
} from "@/lib/community-messenger/messenger-sub-screen-route";
import {
  inferMessengerEntryOriginFromReferrer,
  parseMessengerEntryOrigin,
  resolveMessengerHomeTier1BackHref,
  persistMessengerEntryOrigin,
  readStoredMessengerEntryOrigin,
  type MessengerEntryOrigin,
} from "@/lib/community-messenger/messenger-entry-origin";
import type { CommunityMessengerBootstrap } from "@/lib/community-messenger/types";
import { guardedRouterReplace } from "@/lib/dev/network-loop-guard";
import { MessengerPullRefreshStickyBelow } from "@/components/community-messenger/MessengerPullRefreshStickyBelow";
import { useRegisterMessengerSplitChrome } from "@/components/community-messenger/MessengerSplitChromeContext";
import { useIsMessengerSplitViewport } from "@/hooks/use-is-messenger-split-viewport";
import { parseCommunityMessengerRoomIdFromPathname } from "@/lib/community-messenger/messenger-room-pathname";
import type {
  MessengerNotificationSettings,
  FriendSheetState,
} from "@/lib/community-messenger/home/community-messenger-home-types";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { resolveTier1BarLabel } from "@/lib/layout/resolve-tier1-bar-label";
import { NAV_DOT_LABEL_KEYS } from "@/lib/main-menu/bottom-nav-config";

type Args = {
  router: AppRouterInstance;
  searchParams: ReadonlyURLSearchParams;
  setMainTier1Extras: ((next: MainTier1ExtrasState | null) => void) | null | undefined;
  headerActionsNode: ReactNode;
  /** 허브 머리글(휴대폰 1단·태블릿 위 막대)에 등록하는 검색·설정 동작 — 종은 머리글이 갖는다(남은 위험 설계 판 2 §2-A) */
  headerChatActions?: MainTier1ChatActions | null;
  roomActionSheetOpen: boolean;
  setRoomActionSheet: Dispatch<SetStateAction<unknown>>;
  setOpenedMenuItemId: Dispatch<SetStateAction<string | null>>;
  setIncomingCallSoundEnabled: Dispatch<SetStateAction<boolean>>;
  setIncomingCallBannerEnabled: Dispatch<SetStateAction<boolean>>;
  setLocalSettings: Dispatch<SetStateAction<CommunityMessengerLocalSettings>>;
  setRecentSearches: Dispatch<SetStateAction<string[]>>;
  recentSearches: string[];
  setDismissedNotificationIds: Dispatch<SetStateAction<string[]>>;
  /** 옛 주소 `?tab=settings` — 채팅 설정 하위 화면으로 바꿔 연다 */
  openSettingsScreen: (mode: "replace") => void;
  /** 채팅 하위 화면(친구 고르기 등) 머리글 오른쪽 — 그룹 대화 「고른 수」 */
  subScreenRightSlot?: ReactNode;
  setMainSection: Dispatch<SetStateAction<MessengerMainSection>>;
  setChatInboxFilter: Dispatch<SetStateAction<MessengerChatInboxFilter>>;
  setChatKindFilter: Dispatch<SetStateAction<MessengerChatKindFilter>>;
  setNotificationSettings: Dispatch<SetStateAction<MessengerNotificationSettings>>;
  data: CommunityMessengerBootstrap | null;
  /** `/philife` 헤더 푸시 스택: URL `section` 동기화·1단 `rightSlot` 은 별도 처리 */
  fromPhilifeHeaderStack?: boolean;
  mainSection: MessengerMainSection;
  /** 사용자 탭 pending — URL sync 가 제품 transition 을 재기동하지 않게 함 */
  pendingUserSectionRef: MutableRefObject<MessengerMainSection | null>;
  /**
   * 거래/배달 전용 서브 라우트 모드.
   * - `null` 이면 인박스: `?from=community|trade|delivery` 로 1단 헤더 뒤로가기 분기.
   * - `"trade" | "delivery"` 면 1단 헤더 제목을 해당 채팅 scope 로,
   *   뒤로가기는 메신저 인박스(`/community-messenger?section=chats` + `?from` 보존).
   */
  pillar?: "trade" | "delivery" | null;
};

export function useCommunityMessengerHomeShellEffects({
  router,
  searchParams,
  setMainTier1Extras,
  headerActionsNode,
  headerChatActions = null,
  roomActionSheetOpen,
  setRoomActionSheet,
  setOpenedMenuItemId,
  setIncomingCallSoundEnabled,
  setIncomingCallBannerEnabled,
  setLocalSettings,
  setRecentSearches,
  recentSearches,
  setDismissedNotificationIds,
  openSettingsScreen,
  subScreenRightSlot = null,
  setMainSection,
  setChatInboxFilter,
  setChatKindFilter,
  setNotificationSettings,
  data,
  fromPhilifeHeaderStack = false,
  mainSection,
  pendingUserSectionRef,
  pillar = null,
}: Args): void {
  const pathname = usePathname() ?? "";
  /**
   * Keep-alive: inactive messenger hub stays mounted under other tabs.
   * `useSearchParams` reflects the *current* URL — without this gate, empty
   * `section` on `/market` etc. triggers replace back to `?section=chats`
   * and blocks bottom-nav navigation.
   */
  const isMessengerHubRoute = pathname === "/community-messenger";
  const roomIdFromPath = parseCommunityMessengerRoomIdFromPathname(pathname);
  const isMessengerSplit = useIsMessengerSplitViewport();
  const isMessengerStickyRoomSectionRoute =
    isMessengerSplit && roomIdFromPath != null && pathname.startsWith("/community-messenger/rooms/");
  const shouldSyncSectionFromUrl = isMessengerHubRoute || isMessengerStickyRoomSectionRoute;
  const sectionUrlBasePath = isMessengerStickyRoomSectionRoute
    ? `/community-messenger/rooms/${encodeURIComponent(roomIdFromPath!)}`
    : "/community-messenger";
  const { t, tt } = useI18n();
  const lastRegisteredTier1ExtrasRef = useRef<MainTier1ExtrasState | null>(null);
  /** `useSearchParams` 객체는 렌더마다 참조가 바뀔 수 있음 → primitive deps 만 사용 */
  const queryString = searchParams.toString();
  const activeTab = searchParams.get("tab")?.trim() ?? "";
  const activeSection = searchParams.get("section")?.trim() ?? "";
  const activeFilter =
    searchParams.get("inbox")?.trim() || searchParams.get("filter")?.trim() || "";
  const activeKind = searchParams.get("kind")?.trim() ?? "";
  const fromParam = searchParams.get("from")?.trim() ?? "";

  useEffect(() => {
    if (!roomActionSheetOpen) return;
    const handleViewportChange = () => {
      setRoomActionSheet(null);
      setOpenedMenuItemId((current) => (current?.startsWith("room:menu:") ? null : current));
    };
    window.addEventListener("resize", handleViewportChange);
    return () => window.removeEventListener("resize", handleViewportChange);
  }, [roomActionSheetOpen, setOpenedMenuItemId, setRoomActionSheet]);

  useEffect(() => {
    setIncomingCallSoundEnabled(isCommunityMessengerIncomingCallSoundEnabled());
    setIncomingCallBannerEnabled(isCommunityMessengerIncomingCallBannerEnabled());
    setLocalSettings(readCommunityMessengerLocalSettings());
    if (typeof window !== "undefined") {
      try {
        const raw = window.localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            setRecentSearches(
              parsed
                .map((item) => (typeof item === "string" ? item.trim() : ""))
                .filter(Boolean)
                .slice(0, 8)
            );
          }
        }
      } catch {
        /* ignore */
      }
      setDismissedNotificationIds(readDismissedCommunityMessengerNotificationIds());
    }
  }, [
    setDismissedNotificationIds,
    setIncomingCallBannerEnabled,
    setIncomingCallSoundEnabled,
    setLocalSettings,
    setRecentSearches,
  ]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(RECENT_SEARCHES_STORAGE_KEY, JSON.stringify(recentSearches.slice(0, 8)));
    } catch {
      /* ignore */
    }
  }, [recentSearches]);

  useEffect(() => {
    if (!shouldSyncSectionFromUrl) return;
    if (fromPhilifeHeaderStack || pillar != null) return;
    const preserveFrom = fromParam ? `&from=${encodeURIComponent(fromParam)}` : "";
    if (activeTab === "settings") {
      /** 채팅 설정은 시트가 아니라 하위 화면 (채팅 시안 4판 「7. 채팅 설정」) — 옛 주소는 설정 화면 주소로 바꾼다 */
      openSettingsScreen("replace");
      return;
    }
    if (activeTab === "friends") {
      setMainSection((prev) => {
        const decision = shouldApplyMessengerUrlSectionSync({
          urlSection: "friends",
          localSection: prev,
          pendingUserSection: pendingUserSectionRef.current,
        });
        if (decision === "clear_pending") {
          pendingUserSectionRef.current = null;
          return prev;
        }
        if (decision === "noop") return prev;
        pendingUserSectionRef.current = null;
        return "friends";
      });
      /** 채팅 P0-3: 주소 정리는 제자리 교체(서버 요청 없음) */
      guardedRouterReplace(messengerInPlaceUrlRouter, `${sectionUrlBasePath}?section=friends${preserveFrom}`, {
        source: "messenger-home-shell",
        reason: "legacy_tab_friends",
        scroll: false,
      });
      return;
    }
    const resolvedSection = resolveMessengerSection(activeSection || undefined, activeTab || undefined);
    const { inbox, kind: nextKind } = resolveMessengerChatFilters(
      activeFilter || undefined,
      activeKind || undefined,
      activeTab || undefined
    );
    setMainSection((prev) => {
      const decision = shouldApplyMessengerUrlSectionSync({
        urlSection: resolvedSection,
        localSection: prev,
        pendingUserSection: pendingUserSectionRef.current,
      });
      if (decision === "clear_pending") {
        pendingUserSectionRef.current = null;
        return prev;
      }
      if (decision === "noop") return prev;
      pendingUserSectionRef.current = null;
      return resolvedSection;
    });
    setChatInboxFilter((prev) => (prev === inbox ? prev : inbox));
    setChatKindFilter((prev) => (prev === nextKind ? prev : nextKind));
    // 사용자 탭 pending 중에는 빈 section → 기본 chats replace 로 싸움을 만들지 않는다.
    /**
     * 채팅 P0-3 (M5): 태블릿 분할 화면의 방 주소에는 기본 탭(`?section=chats`)을 다시 써 넣지 않는다 —
     * 빈 section = chats 로 같은 화면이고, 써 넣으면 방 진입마다 주소가 2번 바뀌었다(실측).
     * 메신저 홈 주소는 기본 탭을 제자리 교체로 적는다(서버 요청 없음).
     */
    if (
      !isMessengerStickyRoomSectionRoute &&
      !activeSection.trim() &&
      !activeTab.trim() &&
      pendingUserSectionRef.current == null
    ) {
      const qs = new URLSearchParams();
      qs.set("section", "chats");
      messengerChatFiltersToSearchParams(inbox, nextKind).forEach((value, key) => qs.set(key, value));
      if (fromParam) qs.set("from", fromParam);
      guardedRouterReplace(messengerInPlaceUrlRouter, `${sectionUrlBasePath}?${qs.toString()}`, {
        source: "messenger-home-shell",
        reason: "default_section_chats",
        scroll: false,
      });
    }
  }, [
    activeFilter,
    activeKind,
    activeSection,
    activeTab,
    fromParam,
    fromPhilifeHeaderStack,
    openSettingsScreen,
    pendingUserSectionRef,
    pillar,
    router,
    sectionUrlBasePath,
    setChatInboxFilter,
    setChatKindFilter,
    setMainSection,
    shouldSyncSectionFromUrl,
  ]);

  const entryOrigin: MessengerEntryOrigin = useMemo(
    () => parseMessengerEntryOrigin(fromParam || null),
    [fromParam]
  );

  /**
   * 진입 출처(`?from=`) 가 비어 있고 인박스(메신저 홈 + 거래/배달 서브 라우트) 마운트 직후라면,
   * referrer 가 같은 origin 의 `/community`·`/stores` 일 때 `?from=community|delivery` 를 1회 주입한다.
   *
   * 명시적 `?from=` 이 있으면 그대로 존중(`parseMessengerEntryOrigin` 가 우선).
   * 새창·딥링크에서는 referrer 가 비어 영향이 없다(기본 백 href = `/philife`).
   */
  useEffect(() => {
    if (!isMessengerHubRoute) return;
    if (fromPhilifeHeaderStack) return;
    if (entryOrigin) return;
    if (typeof window === "undefined") return;
    const inferred = inferMessengerEntryOriginFromReferrer();
    if (!inferred) return;
    const next = new URLSearchParams(window.location.search);
    if (next.get("from")) return;
    next.set("from", inferred);
    const nextUrl = `${window.location.pathname}?${next.toString()}`;
    guardedRouterReplace(router, nextUrl, {
      source: "messenger-home-shell",
      reason: "infer_entry_origin",
      scroll: false,
    });
    /** referrer 는 한 번만 사용 — 무한 replace 방지(ESLint 의존성: 마운트 시 한 번) */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMessengerHubRoute]);

  useLayoutEffect(() => {
    if (!isMessengerHubRoute) {
      if (setMainTier1Extras && lastRegisteredTier1ExtrasRef.current != null) {
        lastRegisteredTier1ExtrasRef.current = null;
        setMainTier1Extras(null);
      }
      return;
    }
    if (fromPhilifeHeaderStack) return;
    if (!setMainTier1Extras) return;
    const fromUrl = parseMessengerEntryOrigin(fromParam || null);
    if (fromUrl) persistMessengerEntryOrigin(fromUrl);
    const resolvedOrigin: MessengerEntryOrigin = fromUrl ?? readStoredMessengerEntryOrigin();

    /** 모바일 1단 제목 — `resolve-main-tier1` 첫 프레임 제목과 같은 키 (주문 = 「주문 채팅」, 채팅 시안 4판) */
    const titleText =
      pillar === "trade" ? "nav_trade_chat_label"
      : pillar === "delivery" ? "community_messenger_order_chats"
      : messengerSectionLabel(mainSection);
    const backHref = resolveMessengerHomeTier1BackHref({
      pillar: pillar ?? null,
      mainSection,
      origin: resolvedOrigin,
    });
    const hideSectionBack = pillar == null;

    if (isMessengerSplit) {
      lastRegisteredTier1ExtrasRef.current = null;
      setMainTier1Extras(null);
      return () => setMainTier1Extras(null);
    }

    /**
     * 보관함(`?section=archive`) = 공통 하위 화면 머리글 — 제목·뒤로는 `resolve-main-tier1`(주소) 값 그대로.
     * 허브 오른쪽 아이콘·뒤로 숨김을 덮어쓰지 않는다 (채팅 시안 4판 「4. 보관함」: 오른쪽 동작 없음).
     */
    const archiveSubScreen = pillar == null && isMessengerHomeSubScreenSearch(queryString);
    const nextExtras: MainTier1ExtrasState = archiveSubScreen
      ? {
          /** 친구 고르기(그룹) 오른쪽 「고른 수」 — 나머지 하위 화면은 오른쪽 동작 없음 */
          tier1:
            subScreenRightSlot != null
              ? { hideTier1BottomBorder: true, rightSlot: subScreenRightSlot }
              : { hideTier1BottomBorder: true },
          stickyBelow: !fromPhilifeHeaderStack ? <MessengerPullRefreshStickyBelow /> : undefined,
        }
      : {
          tier1: {
            /** 인박스 = 동작만(머리글이 같은 자리에 그림·종) · 거래/주문 모드 = 노드 그대로 */
            ...(pillar == null && headerChatActions
              ? { chatActions: headerChatActions }
              : { rightSlot: headerActionsNode }),
            titleText,
            subtitle: "",
            hideTier1BottomBorder: true,
            alignTier1TitleStart: true,
            hideBack: hideSectionBack,
            backHref: hideSectionBack ? undefined : backHref,
            preferHistoryBack: false,
          },
          stickyBelow: !fromPhilifeHeaderStack ? <MessengerPullRefreshStickyBelow /> : undefined,
        };
    const prevRegistered = lastRegisteredTier1ExtrasRef.current;
    if (prevRegistered == null || !sameMainTier1ExtrasState(prevRegistered, nextExtras)) {
      lastRegisteredTier1ExtrasRef.current = nextExtras;
      setMainTier1Extras(nextExtras);
    }
    return () => {
      lastRegisteredTier1ExtrasRef.current = null;
      setMainTier1Extras(null);
    };
  }, [
    headerActionsNode,
    headerChatActions,
    mainSection,
    setMainTier1Extras,
    fromPhilifeHeaderStack,
    pillar,
    fromParam,
    isMessengerSplit,
    isMessengerHubRoute,
    queryString,
    subScreenRightSlot,
  ]);

  /**
   * 분할 화면(≥768)은 1단 머리글 대신 분할 머리글 — 친구 고르기·채팅 설정·채팅 검색은 같은 제목 + 뒤로(설정 상세 = 설정 첫 화면, 나머지 = 대화 탭).
   */
  /**
   * 분할 화면 방 주소(`/community-messenger/rooms/:id?section=search`)도 왼쪽은 같은 홈 하위 화면이다 — 채팅 검색 결과로 방을 열어도
   * 머리글이 「채팅 검색」+뒤로로 남는다. 이때 뒤로 = 방은 그대로 두고 하위 화면만 닫기(`section` 뺀 방 주소). (2026-11-16 감사 P1)
   */
  const splitSubScreen =
    pillar == null && (isMessengerHubRoute || isMessengerStickyRoomSectionRoute)
      ? parseMessengerSubScreen(queryString)
      : null;
  /** 시안 §4-1 (Owner 2026-11-19): 분할 화면 메신저 홈(대화·친구·통화)은 휴대폰 1단처럼 telRING 워드마크 — 보관함·하위 화면은 그대로 */
  const splitHubTitle =
    pillar == null && splitSubScreen == null && MESSENGER_MAIN_SECTION_TAB_ORDER.includes(mainSection);
  const splitTitleText =
    pillar === "trade"
      ? resolveTier1BarLabel(t, tt, "nav_trade_chat_label") ?? ""
      : pillar === "delivery"
        ? /** 채팅 시안 4판 — 「주문 채팅」(띄어 씀), 모바일 1단 제목과 같은 키 */
          resolveTier1BarLabel(t, tt, "community_messenger_order_chats") ?? ""
        : splitSubScreen
          ? t(messengerSubScreenTitleKey(splitSubScreen))
          : splitHubTitle
            ? t(NAV_DOT_LABEL_KEYS.chat)
            : messengerSectionLabel(mainSection);
  const splitBackHref =
    pillar != null
      ? resolveMessengerHomeTier1BackHref({
          pillar,
          mainSection,
          origin: parseMessengerEntryOrigin(fromParam || null) ?? readStoredMessengerEntryOrigin(),
        })
      : splitSubScreen
        ? isMessengerStickyRoomSectionRoute
          ? messengerRoomHrefWithoutSubScreen(pathname, queryString)
          : messengerSubScreenBackHref(splitSubScreen, fromParam || null)
        : undefined;

  /** 인박스 허브 = 동작만 등록(막대가 같은 자리에 그림·종, §2-A) · 하위 화면 = 그 노드 · 거래/주문 모드 = 노드 그대로 */
  const splitChatActions =
    roomIdFromPath || splitSubScreen || pillar != null ? null : headerChatActions;
  useRegisterMessengerSplitChrome(
    !fromPhilifeHeaderStack && isMessengerSplit,
    splitTitleText,
    pillar != null || splitSubScreen != null,
    splitBackHref,
    roomIdFromPath ? null : splitSubScreen ? subScreenRightSlot : splitChatActions ? null : headerActionsNode,
    splitHubTitle,
    splitChatActions
  );

  useEffect(() => {
    let cancelled = false;
    const cancelSchedule = scheduleStartupApiDeferred(
      "notification-settings-messenger-home",
      () => {
        void (async () => {
          try {
            const snapshot = await fetchMeNotificationSettingsSnapshot();
            if (!cancelled && snapshot?.ok && snapshot.settings) {
              setNotificationSettings((prev) => {
                const next: MessengerNotificationSettings = {
                  trade_chat_enabled: snapshot.settings?.trade_chat_enabled !== false,
                  community_chat_enabled: snapshot.settings?.community_chat_enabled !== false,
                  order_enabled: snapshot.settings?.order_enabled !== false,
                  store_enabled: snapshot.settings?.store_enabled !== false,
                  sound_enabled: snapshot.settings?.sound_enabled !== false,
                  vibration_enabled: snapshot.settings?.vibration_enabled !== false,
                };
                if (
                  prev.trade_chat_enabled === next.trade_chat_enabled &&
                  prev.community_chat_enabled === next.community_chat_enabled &&
                  prev.order_enabled === next.order_enabled &&
                  prev.store_enabled === next.store_enabled &&
                  prev.sound_enabled === next.sound_enabled &&
                  prev.vibration_enabled === next.vibration_enabled
                ) {
                  return prev;
                }
                return next;
              });
            }
          } catch {
            /* ignore */
          }
        })();
      },
      { delayMs: 150 }
    );
    return () => {
      cancelled = true;
      cancelSchedule();
    };
  }, [setNotificationSettings]);
}
